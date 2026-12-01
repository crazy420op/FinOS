import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/pool.js";
import { assertRuntimeRole } from "../src/runtimeSafety.js";
import { prepareIsolatedPostgresTestDatabase } from "./support/postgresRuntime.js";

describe("job-scoped worker role on real PostgreSQL", () => {
  let isolated: Awaited<ReturnType<typeof prepareIsolatedPostgresTestDatabase>>;
  let worker: Db;
  let roleName: string;
  let businessId: string;
  let otherBusinessId: string;

  beforeAll(async () => {
    isolated = await prepareIsolatedPostgresTestDatabase();
    roleName = `finos_worker_test_${randomUUID().replaceAll("-", "")}`;
    const password = randomBytes(24).toString("base64url");
    const create = await isolated.admin.pool.query<{ sql: string }>(
      "SELECT format('CREATE ROLE %I LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', $1::text, $2::text) AS sql",
      [roleName, password],
    );
    await isolated.admin.pool.query(create.rows[0]!.sql);
    const grant = await isolated.admin.pool.query<{ sql: string }>(
      "SELECT format('GRANT finos_worker TO %I', $1::text) AS sql", [roleName],
    );
    await isolated.admin.pool.query(grant.rows[0]!.sql);
    const url = new URL(isolated.adminConnectionString);
    url.username = roleName;
    url.password = password;
    worker = new Db({ connectionString: url.toString() });

    businessId = randomUUID();
    otherBusinessId = randomUUID();
    for (const [id, name] of [[businessId, "Disposable worker role tenant A"], [otherBusinessId, "Disposable worker role tenant B"]]) {
      await isolated.admin.pool.query("INSERT INTO finos.businesses (id, legal_name) VALUES ($1,$2)", [id, name]);
      await isolated.admin.pool.query("INSERT INTO finos.business_state (business_id) VALUES ($1)", [id]);
    }
    await isolated.admin.pool.query(
      `INSERT INTO finos.outbox (business_id, aggregate_type, aggregate_id, event_type, payload, sequence)
       VALUES ($1,'test', $2, 'worker.reminder.send', '{}'::jsonb, $3)`,
      [businessId, randomUUID(), Math.floor(Math.random() * 1_000_000_000) + 1_000_000_000],
    );
  }, 120000);

  afterAll(async () => {
    await worker?.end();
    if (isolated && roleName) {
      await isolated.admin.pool.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename=$1", [roleName]);
      const drop = await isolated.admin.pool.query<{ sql: string }>(
        "SELECT format('DROP ROLE IF EXISTS %I', $1::text) AS sql", [roleName],
      );
      await isolated.admin.pool.query(drop.rows[0]!.sql);
    }
    await isolated?.cleanup();
  }, 30000);

  async function privilege(table: string, right: string): Promise<boolean> {
    const result = await isolated.admin.pool.query<{ ok: boolean }>(
      "SELECT has_table_privilege($1, $2, $3) AS ok", [roleName, `finos.${table}`, right],
    );
    return result.rows[0]!.ok;
  }

  it("accepts the scoped worker role and rejects other runtime roles", async () => {
    await expect(assertRuntimeRole(worker.pool, "worker")).resolves.toBeUndefined();
    await expect(assertRuntimeRole(isolated.admin.pool, "worker")).rejects.toThrow("Unsafe worker");
    await expect(assertRuntimeRole(isolated.runtime.pool, "worker")).rejects.toThrow("Unsafe worker");
  });

  it("rejects a worker role that inherits accounting roles or bypasses RLS", async () => {
    const grant = await isolated.admin.pool.query<{ sql: string }>(
      "SELECT format('GRANT finos_app TO %I', $1::text) AS sql", [roleName],
    );
    const revoke = await isolated.admin.pool.query<{ sql: string }>(
      "SELECT format('REVOKE finos_app FROM %I', $1::text) AS sql", [roleName],
    );
    await isolated.admin.pool.query(grant.rows[0]!.sql);
    try { await expect(assertRuntimeRole(worker.pool, "worker")).rejects.toThrow("Unsafe worker"); }
    finally { await isolated.admin.pool.query(revoke.rows[0]!.sql); }

    await isolated.admin.pool.query("ALTER ROLE " + roleName + " BYPASSRLS");
    try { await expect(assertRuntimeRole(worker.pool, "worker")).rejects.toThrow("Unsafe worker"); }
    finally { await isolated.admin.pool.query("ALTER ROLE " + roleName + " NOBYPASSRLS"); }
  });

  it("grants only delivery read/write and audited recovery writes", async () => {
    expect(await privilege("outbox", "SELECT")).toBe(true);
    for (const right of ["INSERT", "UPDATE", "DELETE"]) expect(await privilege("outbox", right)).toBe(false);
    for (const right of ["SELECT", "INSERT", "UPDATE"]) expect(await privilege("outbox_delivery", right)).toBe(true);
    expect(await privilege("outbox_delivery", "DELETE")).toBe(false);
    expect(await privilege("audit_events", "INSERT")).toBe(true);
    expect(await privilege("business_state", "SELECT")).toBe(true);
    expect(await privilege("business_state", "UPDATE")).toBe(true);
    for (const table of ["journals", "journal_lines", "invoices", "bills", "receipts", "allocations"]) {
      for (const right of ["INSERT", "UPDATE", "DELETE"]) expect(await privilege(table, right)).toBe(false);
    }
    await expect(worker.withBusiness(businessId, client => client.query("DELETE FROM finos.journals WHERE business_id=$1", [businessId]))).rejects.toThrow(/permission denied/);
    await expect(worker.withBusiness(businessId, client => client.query("DELETE FROM finos.outbox_delivery WHERE business_id=$1", [businessId]))).rejects.toThrow(/permission denied/);
    await expect(worker.withBusiness(businessId, client => client.query("UPDATE finos.business_state SET version=version+1 WHERE business_id=$1", [businessId]))).resolves.toBeDefined();
  });

  it("keeps tenant policies in force for the worker connection", async () => {
    const own = await worker.withBusiness(businessId, client => client.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM finos.outbox WHERE event_type='worker.reminder.send'",
    ));
    expect(own.rows[0]!.n).toBeGreaterThan(0);
    const other = await worker.withBusiness(otherBusinessId, client => client.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM finos.outbox",
    ));
    expect(other.rows[0]!.n).toBe(0);
  });
});
