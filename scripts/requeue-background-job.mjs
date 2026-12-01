// Explicit DB-operator recovery. Does not clear reminder dispatch records or
// idempotency results; an uncertain reminder remains blocked from automatic send.
import { Db, OutboxDeliveryRepo, assertDatabaseTransport, assertRuntimeRole } from "@finos/database";
const [businessId, jobId, requestId, reason] = process.argv.slice(2);
if (!businessId || !jobId || !requestId || !reason) throw new Error("Usage: node scripts/requeue-background-job.mjs BUSINESS_ID JOB_ID REQUEST_UUID REASON");
const connectionString = process.env.FINOS_WORKER_DATABASE_URL;
if (!connectionString) throw new Error("FINOS_WORKER_DATABASE_URL is required; no application database fallback is used");
let url;
try { url = new URL(connectionString); } catch { throw new Error("FINOS_WORKER_DATABASE_URL must be an explicit PostgreSQL URL."); }
assertDatabaseTransport(url, process.env);
const db = new Db({ connectionString });
try {
  await assertRuntimeRole(db.pool, "worker");
  const repo = new OutboxDeliveryRepo(db, { eventTypes: ["worker.invoice.pdf", "worker.reminder.send", "worker.gst.snapshot"] });
  console.log(JSON.stringify(await repo.requeue(businessId, jobId, { requestId, reason })));
} finally { await db.end(); }
