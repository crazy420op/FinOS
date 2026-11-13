import { Db, OutboxDeliveryRepo, assertRuntimeRole } from "@finos/database";
import { DurableWorker } from "./durableWorker.js";
import { applicationJobHandler, verifyWorkerAccess } from "./httpHandler.js";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

// Explicit worker credentials/context are required; no demo or user-DB fallback.
const connectionString = required("FINOS_WORKER_DATABASE_URL");
const businessId = required("FINOS_WORKER_BUSINESS_ID").toLowerCase();
const handler = applicationJobHandler({ baseUrl: required("FINOS_WORKER_BASE_URL"), apiKey: required("FINOS_WORKER_API_KEY") });
if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(businessId)) throw new Error("FINOS_WORKER_BUSINESS_ID must be a UUID");
await verifyWorkerAccess({ baseUrl: required("FINOS_WORKER_BASE_URL"), apiKey: required("FINOS_WORKER_API_KEY"), businessId });
const db = new Db({ connectionString });
try {
  await assertRuntimeRole(db.pool, "workspace");
  const repo = new OutboxDeliveryRepo(db, { eventTypes: ["worker.invoice.pdf", "worker.reminder.send", "worker.gst.snapshot"] });
  const worker = new DurableWorker(repo, handler);
  // A bounded one-shot consumer, suitable for an external scheduler. Concurrent
  // invocations coordinate through PostgreSQL; no process-local ack sets remain.
  const result = await worker.runOnce(businessId);
  console.log(JSON.stringify(result));
  if (result.failed || result.lost) process.exitCode = 1;
} finally {
  await db.end();
}
