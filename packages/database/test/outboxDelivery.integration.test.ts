import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Db } from "../src/pool.js";
import { OutboxDeliveryRepo } from "../src/outboxDelivery.js";

const url = process.env.FINOS_TEST_DATABASE_URL;
describe.skipIf(!url)("durable delivery on isolated PostgreSQL", () => {
  let admin: Db;
  let runtime: Db;
  let repo: OutboxDeliveryRepo;
  const businesses: string[] = [];
  async function seed(count = 1) {
    const businessId = randomUUID(); businesses.push(businessId);
    await admin.pool.query("INSERT INTO finos.businesses (id,legal_name,name) VALUES ($1,'Worker test','Worker test')", [businessId]);
    for (let index = 0; index < count; index++) await admin.pool.query("INSERT INTO finos.outbox (business_id,id,aggregate_type,aggregate_id,event_type,payload,sequence) VALUES ($1,$2,'invoice','one','worker.invoice.pdf','{}',$3)", [businessId, `message-${index}`, index + 1]);
    await repo.prepare(businessId, count);
    return businessId;
  }
  beforeAll(async () => {
    execFileSync(process.execPath, [fileURLToPath(new URL("../../../scripts/migrate.mjs", import.meta.url))], { env: { ...process.env, FINOS_DATABASE_URL: url! }, timeout: 45000 });
    admin = new Db({ connectionString: url! });
    // The disposable database uses password authentication in CI. Keep the
    // non-owner role so these tests still exercise real tenant isolation.
    const runtimePassword = randomUUID();
    await admin.pool.query(`ALTER ROLE finos_app PASSWORD '${runtimePassword}'`);
    const runtimeUrl = new URL(url!); runtimeUrl.username = "finos_app"; runtimeUrl.password = runtimePassword;
    runtime = new Db({ connectionString: runtimeUrl.toString() });
    repo = new OutboxDeliveryRepo(runtime);
  }, 60000);
  afterAll(async () => {
    if (admin) {
      for (const businessId of businesses) {
        await admin.pool.query("DELETE FROM finos.outbox WHERE business_id=$1", [businessId]);
        await admin.pool.query("DELETE FROM finos.businesses WHERE id=$1", [businessId]);
      }
      await admin.end();
    }
    if (runtime) await runtime.end();
  });

  it("claims one message once under 40 concurrent consumers and remembers completion after restart", async () => {
    const businessId = await seed();
    const claims = (await Promise.all(Array.from({ length: 40 }, () => repo.claim(businessId)))).filter(claim => claim !== undefined);
    expect(claims).toHaveLength(1);
    const claim = claims[0]!;
    expect(await repo.complete(businessId, claim.message.id, claim.token)).toBe(true);
    const restarted = new OutboxDeliveryRepo(runtime);
    expect(await restarted.claim(businessId)).toBeUndefined();
  });

  it("clears a previous failure code when a retry completes successfully", async () => {
    const businessId = await seed();
    const first = (await repo.claim(businessId))!;
    expect(await repo.fail(businessId, first.message.id, first.token, { errorCode: "TRANSIENT", retryMs: 0 })).toBe(true);
    const retry = (await repo.claim(businessId))!;
    expect(await repo.complete(businessId, retry.message.id, retry.token)).toBe(true);
    expect(await repo.getDelivery(businessId, retry.message.id)).toMatchObject({ status: "DONE", attempts: 2, lastErrorCode: undefined });
  });

  it("drains 100 jobs through 20 competing consumers with exactly one claim per job", async () => {
    const businessId = await seed(100);
    const seen = new Set<string>();
    const results = await Promise.all(Array.from({ length: 20 }, async () => {
      const consumer = new OutboxDeliveryRepo(runtime);
      let count = 0;
      while (true) {
        const claim = await consumer.claim(businessId);
        if (!claim) return count;
        expect(seen.has(claim.message.id)).toBe(false);
        seen.add(claim.message.id);
        expect(await consumer.complete(businessId, claim.message.id, claim.token)).toBe(true);
        count++;
      }
    }));
    expect(results.reduce((total, value) => total + value, 0)).toBe(100);
    expect(seen.size).toBe(100);
    const state = (await admin.pool.query("SELECT count(*) AS done, max(attempts) AS attempts FROM finos.outbox_delivery WHERE business_id=$1 AND status='DONE'", [businessId])).rows[0];
    expect(state).toMatchObject({ done: "100", attempts: 1 });
  }, 30000);

  it("fences expired owners, issues a fresh token and persists dead letters", async () => {
    const businessId = await seed();
    const first = (await repo.claim(businessId))!;
    await admin.pool.query("UPDATE finos.outbox_delivery SET lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1", [businessId]);
    expect(await repo.complete(businessId, first.message.id, first.token)).toBe(false);
    expect(await repo.heartbeat(businessId, first.message.id, first.token)).toBe(false);
    const second = (await new OutboxDeliveryRepo(runtime).claim(businessId))!;
    expect(second.token).not.toBe(first.token);
    expect(await repo.complete(businessId, first.message.id, first.token)).toBe(false);
    await admin.pool.query("UPDATE finos.outbox_delivery SET attempts=5 WHERE business_id=$1", [businessId]);
    expect(await repo.fail(businessId, second.message.id, second.token, { errorCode: "TEST_FAILURE", retryMs: 0 })).toBe(true);
    expect((await repo.getDelivery(businessId, second.message.id))?.status).toBe("DEAD");
    expect(await new OutboxDeliveryRepo(runtime).claim(businessId)).toBeUndefined();
  });

  it.each(["complete", "heartbeat", "fail"] as const)("rechecks the real clock after %s waits for a row lock", async operation => {
    const businessId = await seed();
    const claim = (await repo.claim(businessId, 1000))!;
    const blocker = await admin.pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM finos.outbox_delivery WHERE business_id=$1 FOR UPDATE", [businessId]);
      const completion = repo[operation](businessId, claim.message.id, claim.token);
      await blocker.query("SELECT pg_sleep(1.2)");
      await blocker.query("COMMIT");
      expect(await completion).toBe(false);
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  });

  it("persists retry backoff and recovers a crashed final attempt as DEAD", async () => {
    const businessId = await seed();
    const claim = (await repo.claim(businessId))!;
    expect(await repo.fail(businessId, claim.message.id, claim.token, { retryMs: 60000 })).toBe(true);
    expect(await new OutboxDeliveryRepo(runtime).claim(businessId)).toBeUndefined();
    await admin.pool.query("UPDATE finos.outbox_delivery SET status='RUNNING',attempts=5,lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1", [businessId]);
    expect(await repo.claim(businessId)).toBeUndefined();
    expect((await repo.getDelivery(businessId, claim.message.id))?.status).toBe("DEAD");
  });

  it("limits a production consumer to its explicitly supported job events", async () => {
    const businessId = await seed();
    await admin.pool.query("INSERT INTO finos.outbox (business_id,id,aggregate_type,aggregate_id,event_type,payload,sequence) VALUES ($1,'control-event','journal','one','journal.posted','{}',2)", [businessId]);
    const filtered = new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.invoice.pdf"] });
    expect(await filtered.prepare(businessId)).toBe(0);
    const claim = (await filtered.claim(businessId))!;
    expect(claim.message.eventType).toBe("worker.invoice.pdf");
    expect(await filtered.complete(businessId, claim.message.id, claim.token)).toBe(true);
    await repo.prepare(businessId);
    expect(await filtered.claim(businessId)).toBeUndefined();
    expect((await repo.claim(businessId))?.message.eventType).toBe("journal.posted");
  });

  it("enforces tenant isolation under the actual non-owner runtime role", async () => {
    const first = await seed(); const second = await seed();
    await expect(runtime.withBusiness(first, async client => {
      expect((await client.query("SELECT * FROM finos.outbox_delivery WHERE business_id=$1", [second])).rows).toHaveLength(0);
      await client.query("UPDATE finos.outbox_delivery SET business_id=$1 WHERE business_id=$2", [second, first]);
    })).rejects.toMatchObject({ code: "42501" });
    expect((await repo.getDelivery(second, "message-0"))?.status).toBe("PENDING");
  });
});
