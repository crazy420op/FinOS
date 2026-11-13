import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Db, OutboxDeliveryRepo } from "@finos/database";
import { queueInvoicePdfJob, executeInvoicePdfJob, getJobArtifact, getJobStatus, JobFencedOutError, persistJobArtifact, verifyJobClaim } from "./backgroundJobs";
import { loadWorkspace, invalidateAllWorkspaces } from "./workspace";
import { pg, workspaceRepo } from "./pg";
import { executeGstSnapshotJob, queueGstSnapshotJob } from "./gstJob";
import { authPool } from "./authDb";
import { DurableWorker } from "../../../apps/worker/src/durableWorker";
import { computeInvoiceBalancePaise, executeReminderJob, queueReminderJob, ReminderRecoveryNeededError } from "./reminderJob";
import { ReminderAmbiguousOutcomeError } from "./reminderProvider";

const testUrl = process.env.FINOS_TEST_DATABASE_URL;
describe.skipIf(!testUrl)("real background jobs on disposable PostgreSQL", () => {
  let admin: Db;
  let runtime: Db;
  let businessId: string;
  let invoiceId: string;
  let repo: OutboxDeliveryRepo;
  const jobs: string[] = [];
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected network request in disposable integration tests")));
    vi.stubEnv("FINOS_DATABASE_URL", testUrl!);
    vi.stubEnv("FINOS_AUTH_DATABASE_URL", testUrl!);
    const env = { ...process.env, FINOS_DATABASE_URL: testUrl!, FINOS_AUTH_DATABASE_URL: testUrl! };
    for (const file of ["migrate.mjs", "seed.mjs"]) execFileSync(process.execPath, [fileURLToPath(new URL(`../../../scripts/${file}`, import.meta.url))], { env, timeout: 60000 });
    admin = new Db({ connectionString: testUrl! });
    // Provision a temporary password for the non-owner role on the disposable
    // test database; CI requires password authentication.
    const runtimePassword = randomUUID();
    await admin.pool.query(`ALTER ROLE finos_app PASSWORD '${runtimePassword}'`);
    const runtimeUrl = new URL(testUrl!); runtimeUrl.username = "finos_app"; runtimeUrl.password = runtimePassword;
    runtime = new Db({ connectionString: runtimeUrl.toString() });
    repo = new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.invoice.pdf"] });
    businessId = (await admin.pool.query("SELECT id FROM finos.businesses WHERE name='Anand Traders'")).rows[0].id;
    const workspace = await loadWorkspace(businessId);
    invoiceId = workspace.store.listInvoices(businessId).find(invoice => invoice.status === "POSTED")!.id;
  }, 90000);

  afterEach(async () => {
    if (admin && jobs.length) await admin.pool.query("DELETE FROM finos.outbox WHERE business_id=$1 AND id=ANY($2::text[])", [businessId, jobs.splice(0)]);
    invalidateAllWorkspaces();
  });
  afterAll(async () => {
    if (admin) await admin.end();
    if (runtime) await runtime.end();
    if (testUrl) {
      await pg().end();
      await authPool().end();
      const globalPools = globalThis as unknown as Record<string, unknown>;
      for (const key of ["finosDb", "finosWorkspaceRepo", "finosAuthPool", "finosAuthRoleCheck"]) delete globalPools[key];
    }
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function queue(key = randomUUID()) {
    const workspace = await loadWorkspace(businessId);
    const options = { businessId, invoiceId, idempotencyKey: key, expectedVersion: workspace.version, body: { kind: "INVOICE_PDF", invoiceId } };
    const queued = await queueInvoicePdfJob(options);
    jobs.push(queued.data.jobId);
    return { queued, options };
  }

  async function queueReminder() {
    const workspace = await loadWorkspace(businessId);
    const invoice = workspace.store.listInvoices(businessId).find(entry => entry.status === "POSTED"
      && computeInvoiceBalancePaise(workspace, entry.id) > BigInt(0)
      && workspace.store.getParty(businessId, entry.buyerPartyId)?.phone)!;
    expect(invoice).toBeDefined();
    const body = { kind: "REMINDER", invoiceId: invoice.id, channel: "SMS" };
    const queued = await queueReminderJob({ businessId, invoiceId: invoice.id, channel: "SMS", body,
      idempotencyKey: randomUUID(), expectedVersion: workspace.version });
    jobs.push(queued.data.jobId);
    const reminders = new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.reminder.send"] });
    await reminders.prepare(businessId);
    return { reminders, claim: (await reminders.claim(businessId))! };
  }

  const reminderEnv = { MSG91_AUTH_KEY: "synthetic-test-only", MSG91_FLOW_TEMPLATE_ID: "test-template" };

  async function queueGst(snapshotKind: "GSTR1" | "GSTR3B" = "GSTR1") {
    const workspace = await loadWorkspace(businessId);
    const month = workspace.store.getInvoice(businessId, invoiceId)!.invoiceDate.slice(0, 7);
    const body = { kind: "GST_SNAPSHOT", snapshotKind, from: `${month}-01`, to: `${month}-28` };
    const options = { businessId, snapshotKind, from: body.from, to: body.to,
      idempotencyKey: randomUUID(), expectedVersion: workspace.version, body };
    const queued = await queueGstSnapshotJob(options);
    jobs.push(queued.data.jobId);
    return { queued, options };
  }

  it("queues once, renders actual PDF bytes, and separates the artifact from delivery acknowledgement", async () => {
    const { queued, options } = await queue();
    const replay = await queueInvoicePdfJob(options);
    expect(replay.replayed).toBe(true);
    expect(replay.data.jobId).toBe(queued.data.jobId);
    await repo.prepare(businessId);
    const claim = (await repo.claim(businessId))!;
    const rendered = await executeInvoicePdfJob(businessId, claim.message.id, claim.token);
    expect(rendered.byteSize).toBeGreaterThan(1000);
    const artifact = (await getJobArtifact(businessId, claim.message.id))!;
    expect(artifact.data.subarray(0, 4).toString()).toBe("%PDF");
    expect(artifact.byteSize).toBe(artifact.data.length);
    expect(await getJobStatus(businessId, claim.message.id)).toMatchObject({ status: "running", artifactAvailable: true });
    await expect(executeInvoicePdfJob(businessId, claim.message.id, randomUUID())).rejects.toBeInstanceOf(JobFencedOutError);
    expect(await repo.complete(businessId, claim.message.id, claim.token)).toBe(true);
    expect(await getJobStatus(businessId, claim.message.id)).toMatchObject({ status: "completed" });
    expect(await new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.invoice.pdf"] }).claim(businessId)).toBeUndefined();
  });

  it("reuses the stored PDF after a lost acknowledgement and an expired claim", async () => {
    const { queued } = await queue();
    await repo.prepare(businessId);
    const first = (await repo.claim(businessId))!;
    await executeInvoicePdfJob(businessId, first.message.id, first.token);
    await admin.pool.query("UPDATE finos.outbox_delivery SET lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1 AND id=$2", [businessId, queued.data.jobId]);
    const retry = (await new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.invoice.pdf"] }).claim(businessId))!;
    expect(retry.token).not.toBe(first.token);
    expect(await executeInvoicePdfJob(businessId, retry.message.id, retry.token)).toMatchObject({ reused: true });
    expect(await repo.complete(businessId, retry.message.id, retry.token)).toBe(true);
    expect((await admin.pool.query("SELECT count(*) FROM finos.worker_artifacts WHERE business_id=$1 AND job_id=$2", [businessId, retry.message.id])).rows[0].count).toBe("1");
  });

  it("fences a stale claimant even after the winner stored the artifact, and lets the current claimant reuse it", async () => {
    const { queued } = await queue();
    await repo.prepare(businessId);
    const a = (await repo.claim(businessId))!;

    // A verifies while it still owns the lease.
    const verified = await pg().withBusiness(businessId, (client) =>
      verifyJobClaim(client, businessId, a.message.id, a.token, "worker.invoice.pdf"),
    );
    expect(verified.alreadyCompleted).toBe(false);

    // A's lease expires; B claims the same job.
    await admin.pool.query(
      "UPDATE finos.outbox_delivery SET lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1 AND id=$2",
      [businessId, queued.data.jobId],
    );
    const b = (await new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.invoice.pdf"] }).claim(businessId))!;
    expect(b.message.id).toBe(a.message.id);
    expect(b.token).not.toBe(a.token);

    // B stores the winner artifact.
    const bBytes = Buffer.from("%PDF-1.4 winner bytes");
    const storedByB = await pg().withBusiness(businessId, (client) =>
      persistJobArtifact(client, {
        businessId, jobId: b.message.id, claimToken: b.token,
        contentType: "application/pdf", byteSize: bBytes.length, data: bBytes, filename: "winner.pdf",
      }),
    );
    expect(storedByB).toEqual({ reused: false, byteSize: bBytes.length, filename: "winner.pdf" });

    // A is stale: it must be fenced out even though the winner stored bytes.
    const aBytes = Buffer.from("%PDF-1.4 loser bytes");
    await expect(
      pg().withBusiness(businessId, (client) =>
        persistJobArtifact(client, {
          businessId, jobId: a.message.id, claimToken: a.token,
          contentType: "application/pdf", byteSize: aBytes.length, data: aBytes, filename: "loser.pdf",
        }),
      ),
    ).rejects.toBeInstanceOf(JobFencedOutError);
    expect(await repo.complete(businessId, a.message.id, a.token)).toBe(false);

    // B, still the current unexpired claimant, reuses the winner bytes.
    const reusedByB = await pg().withBusiness(businessId, (client) =>
      persistJobArtifact(client, {
        businessId, jobId: b.message.id, claimToken: b.token,
        contentType: "application/pdf", byteSize: aBytes.length, data: aBytes, filename: "loser.pdf",
      }),
    );
    expect(reusedByB).toEqual({ reused: true, byteSize: bBytes.length, filename: "winner.pdf" });

    const stored = (await getJobArtifact(businessId, b.message.id))!;
    expect(stored.filename).toBe("winner.pdf");
    expect(stored.data.equals(bBytes)).toBe(true);
    expect((await admin.pool.query(
      "SELECT count(*) FROM finos.worker_artifacts WHERE business_id=$1 AND job_id=$2",
      [businessId, b.message.id],
    )).rows[0].count).toBe("1");
    expect(await repo.complete(businessId, b.message.id, b.token)).toBe(true);
  });

  it("fences an expired lease that still owns the token when an artifact already exists", async () => {
    const { queued } = await queue();
    await repo.prepare(businessId);
    const a = (await repo.claim(businessId))!;
    const bytes = Buffer.from("%PDF-1.4 stored before expiry");
    await pg().withBusiness(businessId, (client) =>
      persistJobArtifact(client, {
        businessId, jobId: a.message.id, claimToken: a.token,
        contentType: "application/pdf", byteSize: bytes.length, data: bytes, filename: "stored.pdf",
      }),
    );

    await admin.pool.query(
      "UPDATE finos.outbox_delivery SET lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1 AND id=$2",
      [businessId, queued.data.jobId],
    );

    await expect(
      pg().withBusiness(businessId, (client) =>
        persistJobArtifact(client, {
          businessId, jobId: a.message.id, claimToken: a.token,
          contentType: "application/pdf", byteSize: bytes.length, data: bytes, filename: "stored.pdf",
        }),
      ),
    ).rejects.toBeInstanceOf(JobFencedOutError);
    expect(await repo.complete(businessId, a.message.id, a.token)).toBe(false);
    const stored = (await getJobArtifact(businessId, a.message.id))!;
    expect(stored.data.equals(bytes)).toBe(true);
  });

  it("generates eight real PDFs through six competing durable consumers without duplicates", async () => {
    for (let index = 0; index < 8; index++) await queue();
    const results = await Promise.all(Array.from({ length: 6 }, () => new DurableWorker(repo, async (message, context) => {
      await executeInvoicePdfJob(message.businessId, message.id, context.claimToken);
    }).runOnce(businessId)));
    expect(results.reduce((total, result) => total + result.completed, 0)).toBe(8);
    expect(results.reduce((total, result) => total + result.failed + result.lost, 0)).toBe(0);
    expect((await admin.pool.query("SELECT count(*) FROM finos.worker_artifacts WHERE business_id=$1 AND job_id=ANY($2::text[])", [businessId, jobs])).rows[0].count).toBe("8");
  });

  it("never dispatches a reminder twice when executions race before the first ledger insert", async () => {
    const { claim } = await queueReminder();
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () => new Response(
      JSON.stringify({ type: "success", message: "synthetic-reference" }),
      { status: 200, headers: { "content-type": "application/json" } }));
    const options = { fetchFn, env: reminderEnv };
    const blocker = await admin.pool.connect();
    let executions: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("LOCK TABLE finos.reminder_dispatches IN SHARE MODE");
      executions = Promise.allSettled(Array.from({ length: 2 }, () =>
        executeReminderJob(businessId, claim.message.id, claim.token, options)));
      await vi.waitFor(async () => {
        const waiting = await admin.pool.query("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%INSERT INTO finos.reminder_dispatches%'");
        expect(Number(waiting.rows[0].count)).toBe(2);
      }, { timeout: 5000 });
    } finally {
      await blocker.query("COMMIT");
      blocker.release();
    }
    await executions;
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("retains an unknown provider outcome across retries without sending again", async () => {
    const { claim } = await queueReminder();
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new Error("synthetic connection lost after request"));
    const options = { fetchFn, env: reminderEnv };
    await expect(executeReminderJob(businessId, claim.message.id, claim.token, options)).rejects.toBeInstanceOf(ReminderAmbiguousOutcomeError);
    await expect(executeReminderJob(businessId, claim.message.id, claim.token, options)).rejects.toBeInstanceOf(ReminderRecoveryNeededError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect((await admin.pool.query("SELECT status FROM finos.reminder_dispatches WHERE business_id=$1 AND job_id=$2", [businessId, claim.message.id])).rows[0].status).toBe("UNKNOWN");
  });

  it("recovers a late accepted reminder after lease loss without a second provider call", async () => {
    const { claim, reminders } = await queueReminder();
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () => {
      await admin.pool.query("UPDATE finos.outbox_delivery SET lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1 AND id=$2", [businessId, claim.message.id]);
      return new Response(JSON.stringify({ type: "success", message: "late-synthetic-reference" }), { status: 200 });
    });
    const options = { fetchFn, env: reminderEnv };
    await expect(executeReminderJob(businessId, claim.message.id, claim.token, options)).rejects.toBeInstanceOf(JobFencedOutError);
    expect(await getJobArtifact(businessId, claim.message.id)).toBeNull();
    const retry = (await reminders.claim(businessId))!;
    expect(retry.token).not.toBe(claim.token);
    await executeReminderJob(businessId, retry.message.id, retry.token, { ...options, env: {} });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const receipt = JSON.parse((await getJobArtifact(businessId, claim.message.id))!.data.toString("utf8"));
    expect(receipt).toMatchObject({ status: "accepted", providerRef: "late-synthetic-reference" });
    expect(await reminders.complete(businessId, retry.message.id, retry.token)).toBe(true);
  });

  it("creates a real PREPARED GST snapshot with exact JSON values and idempotent queue replay", async () => {
    const before = (await loadWorkspace(businessId)).store.listGstSnapshots(businessId).length;
    const { queued, options } = await queueGst();
    expect((await queueGstSnapshotJob(options)).data.jobId).toBe(queued.data.jobId);
    const gst = new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.gst.snapshot"] });
    await gst.prepare(businessId);
    const claim = (await gst.claim(businessId))!;
    const result = await executeGstSnapshotJob(businessId, claim.message.id, claim.token);
    const snapshot = (await loadWorkspace(businessId)).store.listGstSnapshots(businessId).find(row => row.id === result.snapshotId)!;
    const artifact = (await getJobArtifact(businessId, claim.message.id))!;
    const json = JSON.parse(artifact.data.toString("utf8"));
    expect(json).toMatchObject({ id: snapshot.id, status: "PREPARED", kind: "GSTR1",
      taxableValue: snapshot.taxableValue.toJSON(), taxAmount: snapshot.taxAmount.toJSON(),
      preparation: { prepared: true, reviewed: false, filed: false } });
    expect((await loadWorkspace(businessId)).store.listGstSnapshots(businessId)).toHaveLength(before + 1);
    expect(await gst.complete(businessId, claim.message.id, claim.token)).toBe(true);
  });

  it("reuses the committed GST snapshot after lease loss and a cold workspace reload", async () => {
    const before = (await loadWorkspace(businessId)).store.listGstSnapshots(businessId).length;
    const { queued } = await queueGst("GSTR3B");
    const gst = new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.gst.snapshot"] });
    await gst.prepare(businessId);
    const claim = (await gst.claim(businessId))!;
    const repository = workspaceRepo();
    const persist = repository.persist.bind(repository);
    const interrupted = vi.spyOn(repository, "persist").mockImplementation(async (...args) => {
      const version = await persist(...args);
      if (args[2].some(change => change.op === "gst_snapshot_insert")) {
        await admin.pool.query("UPDATE finos.outbox_delivery SET lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1 AND id=$2", [businessId, queued.data.jobId]);
      }
      return version;
    });
    try {
      await expect(executeGstSnapshotJob(businessId, claim.message.id, claim.token)).rejects.toBeInstanceOf(JobFencedOutError);
    } finally { interrupted.mockRestore(); }
    expect(await getJobArtifact(businessId, claim.message.id)).toBeNull();
    invalidateAllWorkspaces();
    const snapshots = (await loadWorkspace(businessId)).store.listGstSnapshots(businessId);
    expect(snapshots).toHaveLength(before + 1);
    const snapshotId = snapshots[snapshots.length - 1].id;
    const retry = (await gst.claim(businessId))!;
    const recovered = await executeGstSnapshotJob(businessId, retry.message.id, retry.token);
    expect(recovered.snapshotId).toBe(snapshotId);
    invalidateAllWorkspaces();
    expect((await loadWorkspace(businessId)).store.listGstSnapshots(businessId)).toHaveLength(before + 1);
    expect(await gst.complete(businessId, retry.message.id, retry.token)).toBe(true);
  });

  it("prepares eight GST snapshots through six competing durable consumers", async () => {
    const before = (await loadWorkspace(businessId)).store.listGstSnapshots(businessId).length;
    for (let index = 0; index < 8; index++) await queueGst(index % 2 ? "GSTR1" : "GSTR3B");
    const gst = new OutboxDeliveryRepo(runtime, { eventTypes: ["worker.gst.snapshot"] });
    const results = await Promise.all(Array.from({ length: 6 }, () => new DurableWorker(gst, async (message, context) => {
      await executeGstSnapshotJob(message.businessId, message.id, context.claimToken);
    }).runOnce(businessId)));
    expect(results.reduce((sum, result) => sum + result.completed, 0)).toBe(8);
    expect(results.reduce((sum, result) => sum + result.failed + result.lost, 0)).toBe(0);
    invalidateAllWorkspaces();
    expect((await loadWorkspace(businessId)).store.listGstSnapshots(businessId)).toHaveLength(before + 8);
  });

  it.each(["stopped", "exhausted"] as const)("audits %s recovery once without weakening fencing", async (state) => {
    const { queued } = await queue();
    await repo.prepare(businessId);
    const claim = (await repo.claim(businessId))!;
    const options = { requestId: randomUUID(), reason: "Synthetic recovery; resume PDF preparation" };
    if (state === "stopped") {
      expect(await repo.fail(businessId, claim.message.id, claim.token,
        { errorCode: "PROVIDER_NOT_CONFIGURED", permanent: true })).toBe(true);
      expect(await repo.getDelivery(businessId, claim.message.id)).toMatchObject({ status: "DEAD", attempts: 1 });
    } else {
      await admin.pool.query("UPDATE finos.outbox_delivery SET attempts=max_attempts WHERE business_id=$1 AND id=$2", [businessId, claim.message.id]);
      // A still-live final attempt cannot be stolen by recovery.
      await expect(repo.requeue(businessId, queued.data.jobId, options)).rejects.toThrow("Only a stopped supported job");
      await admin.pool.query("UPDATE finos.outbox_delivery SET lease_until=clock_timestamp()-interval '1 second' WHERE business_id=$1 AND id=$2", [businessId, claim.message.id]);
      expect(await getJobStatus(businessId, queued.data.jobId)).toMatchObject({ status: "dead" });
      // No scheduler/claim sweep runs before operator recovery.
    }
    expect(await repo.requeue(businessId, queued.data.jobId, options)).toEqual({ replayed: false });
    expect(await repo.requeue(businessId, queued.data.jobId, options)).toEqual({ replayed: true });
    const audits = await admin.pool.query("SELECT reason FROM finos.audit_events WHERE business_id=$1 AND correlation_id=$2", [businessId, options.requestId]);
    expect(audits.rows).toEqual([{ reason: options.reason }]);
    const recovered = (await repo.claim(businessId))!;
    expect(recovered.attempts).toBe(1);
    expect(recovered.token).not.toBe(claim.token);
    expect(await repo.complete(businessId, claim.message.id, claim.token)).toBe(false);
    expect(await repo.complete(businessId, recovered.message.id, recovered.token)).toBe(true);
  });
});
