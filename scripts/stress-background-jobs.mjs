// Black-box HTTP + compiled worker test. Only an explicitly confirmed disposable
// local database is accepted. Provider calls must remain disabled in the server.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import pg from "pg";

const connection = process.env.FINOS_TEST_DATABASE_URL;
const base = process.env.FINOS_TEST_URL;
assert(connection && base && process.env.FINOS_DISPOSABLE_TEST === "confirmed", "Explicit disposable test URL, server URL and confirmation are required");
const databaseUrl = new URL(connection);
const baseUrl = new URL(base);
assert(["127.0.0.1", "localhost"].includes(databaseUrl.hostname) && databaseUrl.pathname.startsWith("/finos_"), "Refusing a non-local or non-test database");
assert(["127.0.0.1", "localhost"].includes(baseUrl.hostname), "Refusing a non-local application server");
const pool = new pg.Pool({ connectionString: connection });
const run = promisify(execFile);
const keyIds = [], jobIds = [];
const started = performance.now();
const checks = [];
const reportPath = process.env.FINOS_STRESS_REPORT_PATH ?? "docs/review/background-http-stress.json";

// The compiled worker must run under the job-scoped role, not the web app role.
// Provision a disposable login role that inherits finos_worker from the same
// explicitly confirmed disposable admin connection used for the rest of the run.
const workerRoleName = `finos_worker_test_${randomUUID().replaceAll("-", "")}`;
const workerPassword = randomBytes(24).toString("base64url");

async function key(businessId, permissions) {
  const value = `finos_${randomBytes(24).toString("base64url")}`;
  const hash = createHash("sha256").update(value).digest("hex");
  const row = await pool.query("INSERT INTO finos.api_keys (business_id,name,key_prefix,key_hash,permissions) VALUES ($1,$2,$3,$4,$5::text[]) RETURNING id", [businessId, "disposable-stack-test", value.slice(0, 16), hash, permissions]);
  keyIds.push(row.rows[0].id);
  return value;
}

async function api(path, token, init = {}) {
  const response = await fetch(new URL(path, baseUrl), {
    ...init, redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { ...(token ? { "x-api-key": token } : {}), ...init.headers },
  });
  return response;
}

try {
  const createRole = await pool.query(
    "SELECT format('CREATE ROLE %I LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', $1::text, $2::text) AS sql",
    [workerRoleName, workerPassword],
  );
  await pool.query(createRole.rows[0].sql);
  const grantRole = await pool.query("SELECT format('GRANT finos_worker TO %I', $1::text) AS sql", [workerRoleName]);
  await pool.query(grantRole.rows[0].sql);

  const businessId = (await pool.query("SELECT id FROM finos.businesses WHERE name='Anand Traders'")).rows[0]?.id;
  assert(businessId, "Run the official seed on the disposable database first");
  const producer = await key(businessId, ["dashboard.view", "sales.draft", "sales.view", "gst.prepare", "gst.view", "collect.record", "collect.view"]);
  const consumer = await key(businessId, ["jobs.process"]);
  const salesOnly = await key(businessId, ["sales.view"]);
  const initial = await api("/api/v1/state", producer);
  assert.equal(initial.status, 200);
  const initialBody = await initial.json();
  let version = initialBody.meta.version;
  const invoice = initialBody.data.invoices.find(entry => entry.status === "posted" && entry.total > entry.allocated + (entry.credited ?? 0));
  assert(invoice, "A posted seed invoice is required");

  assert.equal((await api("/api/v1/jobs", undefined, { method: "POST", body: "{}" })).status, 401);
  assert.equal((await api("/api/v1/state", consumer)).status, 403);
  assert.equal((await api("/api/v1/state", producer, { headers: { "x-business-id": randomUUID() } })).status, 403);
  checks.push("unauthenticated, consumer-only and wrong-tenant requests denied");

  async function queue(body) {
    const idempotencyKey = randomUUID();
    const init = { method: "POST", headers: { "content-type": "application/json", "x-workspace-version": version, "idempotency-key": idempotencyKey }, body: JSON.stringify(body) };
    const response = await api("/api/v1/jobs", producer, init);
    const result = await response.json();
    assert.equal(response.status, 202, JSON.stringify(result));
    version = result.meta.version;
    jobIds.push(result.data.jobId);
    const replay = await api("/api/v1/jobs", producer, init);
    assert.equal(replay.status, 202);
    assert.equal((await replay.json()).data.jobId, result.data.jobId);
    return result.data;
  }

  const pdfs = [], snapshots = [];
  for (let i = 0; i < 8; i++) pdfs.push(await queue({ kind: "INVOICE_PDF", invoiceId: invoice.id }));
  const period = invoice.date.slice(0, 7);
  const [year, month] = period.split("-").map(Number);
  const to = `${period}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
  for (const snapshotKind of ["GSTR1", "GSTR3B"]) snapshots.push(await queue({ kind: "GST_SNAPSHOT", snapshotKind, from: `${period}-01`, to }));
  checks.push("ten jobs queued with stale-version idempotent replays");
  assert.equal((await api(`/api/v1/jobs/${snapshots[0].jobId}`, salesOnly)).status, 403);
  assert.equal((await api(`/api/v1/jobs/${pdfs[0].jobId}/execute`, producer, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ claimToken: randomUUID() }) })).status, 403);
  checks.push("per-kind reads and producer/consumer permissions enforced");

  const workerUrl = new URL(connection); workerUrl.username = workerRoleName; workerUrl.password = workerPassword;
  const workerEnv = { ...process.env, NODE_ENV: "production", FINOS_WORKER_DATABASE_URL: workerUrl.toString(), FINOS_WORKER_BUSINESS_ID: businessId, FINOS_WORKER_BASE_URL: baseUrl.origin, FINOS_WORKER_API_KEY: consumer };
  checks.push("compiled consumers use the job-scoped worker database role");
  await assert.rejects(run(process.execPath, ["apps/worker/dist/production.js"], {
    env: { ...workerEnv, FINOS_WORKER_API_KEY: "synthetic-invalid-worker-key" }, timeout: 30000,
  }));
  const unclaimed = await pool.query("SELECT max(attempts) AS maximum FROM finos.outbox_delivery WHERE business_id=$1 AND id=ANY($2::text[])", [businessId, jobIds]);
  assert(unclaimed.rows[0].maximum === null || unclaimed.rows[0].maximum === 0);
  checks.push("invalid service credentials fail preflight without consuming a job attempt");
  const runs = await Promise.all(Array.from({ length: 4 }, () => run(process.execPath, ["apps/worker/dist/production.js"], { env: workerEnv, timeout: 120000, maxBuffer: 65536 })));
  const results = runs.map(result => JSON.parse(result.stdout.trim()));
  assert.equal(results.reduce((sum, result) => sum + result.completed, 0), 10);
  assert.equal(results.reduce((sum, result) => sum + result.failed + result.lost, 0), 0);
  checks.push("four compiled production consumers completed ten HTTP jobs without duplicate claims");

  for (const job of [...pdfs, ...snapshots]) {
    const status = await (await api(`/api/v1/jobs/${job.jobId}`, producer)).json();
    assert.equal(status.data.status, "completed");
    assert.equal(status.data.attempts, 1);
    const artifact = await api(`/api/v1/jobs/${job.jobId}/artifact`, producer);
    assert.equal(artifact.status, 200);
    assert.match(artifact.headers.get("cache-control"), /private.*no-store/);
    if (job.kind === "INVOICE_PDF") {
      assert.equal(Buffer.from(await artifact.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
    } else {
      const body = await artifact.json();
      const snapshot = body.snapshot ?? body;
      assert.equal(snapshot.status, "PREPARED");
      assert(snapshot.id);
    }
  }
  const counts = await pool.query("SELECT count(*) AS count, min(attempts) AS minimum, max(attempts) AS maximum FROM finos.outbox_delivery WHERE business_id=$1 AND id=ANY($2::text[])", [businessId, jobIds]);
  assert.equal(Number(counts.rows[0].count), 10);
  assert.equal(counts.rows[0].minimum, 1);
  assert.equal(counts.rows[0].maximum, 1);
  checks.push("real PDF bytes, PREPARED GST JSON, private downloads and one attempt per job verified");
  const storedArtifacts = await pool.query(
    "SELECT job_id, count(*)::int AS rows, byte_size FROM finos.worker_artifacts WHERE business_id=$1 AND job_id=ANY($2::text[]) GROUP BY job_id, byte_size",
    [businessId, jobIds],
  );
  assert.equal(storedArtifacts.rows.length, 10);
  assert(storedArtifacts.rows.every(row => row.rows === 1 && Number(row.byte_size) > 0), "Each job must own exactly one artifact");
  checks.push("artifacts are keyed one-to-one to completed jobs");
  version = (await (await api("/api/v1/state", producer)).json()).meta.version;
  const reminder = await queue({ kind: "REMINDER", invoiceId: invoice.id, channel: "SMS" });
  await assert.rejects(run(process.execPath, ["apps/worker/dist/production.js"], { env: workerEnv, timeout: 30000 }));
  const stopped = await (await api(`/api/v1/jobs/${reminder.jobId}`, producer)).json();
  assert.equal(stopped.data.status, "dead");
  assert.equal(stopped.data.lastErrorCode, "PROVIDER_NOT_CONFIGURED");
  assert.equal(stopped.data.attempts, 1);
  assert.equal(stopped.data.artifactAvailable, false);
  assert.equal((await pool.query("SELECT count(*) FROM finos.reminder_dispatches WHERE business_id=$1 AND job_id=$2", [businessId, reminder.jobId])).rows[0].count, "0");
  const requestId = randomUUID();
  const recoveryArgs = ["scripts/requeue-background-job.mjs", businessId, reminder.jobId, requestId, "Synthetic provider configuration check; no provider dispatch occurred"];
  assert.equal(JSON.parse((await run(process.execPath, recoveryArgs, { env: workerEnv })).stdout).replayed, false);
  assert.equal(JSON.parse((await run(process.execPath, recoveryArgs, { env: workerEnv })).stdout).replayed, true);
  assert.equal((await pool.query("SELECT count(*) FROM finos.audit_events WHERE business_id=$1 AND correlation_id=$2", [businessId, requestId])).rows[0].count, "1");
  checks.push("unconfigured reminder stops after one attempt without dispatch; operator CLI recovery is audited and idempotent");
  const report = { passed: true, elapsed_ms: Math.round(performance.now() - started), jobs: 10, consumers: 4, checks,
    stopped_configuration_jobs: 1,
    limits: "Dedicated local PostgreSQL and production HTTP server; no live provider delivery or external filing tested." };
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  if (jobIds.length) await pool.query("DELETE FROM finos.outbox WHERE id=ANY($1::text[])", [jobIds]);
  if (keyIds.length) await pool.query("DELETE FROM finos.api_keys WHERE id=ANY($1::uuid[])", [keyIds]);
  await pool.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename=$1", [workerRoleName]);
  const dropRole = await pool.query("SELECT format('DROP ROLE IF EXISTS %I', $1::text) AS sql", [workerRoleName]);
  await pool.query(dropRole.rows[0].sql);
  await pool.end();
}
