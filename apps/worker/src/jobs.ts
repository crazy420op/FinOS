import type { OutboxMessage } from "@finos/domain";

/**
 * Background job handlers. In production these consume the PostgreSQL-backed
 * outbox/jobs table with leases and retry limits; the same handler registry is
 * exercised here against the in-memory outbox for local runs.
 *
 * Each handler must be idempotent: re-running with the same message must not
 * produce duplicate side effects. Handlers use the aggregateId + eventType as
 * the natural idempotency key when calling external services.
 */

export type JobHandler = (message: OutboxMessage) => Promise<void> | void;

const handlers = new Map<string, JobHandler>();

export function register(eventType: string, handler: JobHandler): void {
  handlers.set(eventType, handler);
}

export function dispatch(message: OutboxMessage): Promise<void> | void {
  const handler = handlers.get(message.eventType);
  if (!handler) {
    console.warn(`[worker] no handler for event "${message.eventType}"`);
    return;
  }
  return handler(message);
}

/**
 * Check if a message has already been processed (idempotency at handler level).
 * In production this would query a dedicated processed-outbox table.
 */
const processedOutbox = new Set<string>();

function markProcessed(message: OutboxMessage): void {
  processedOutbox.add(`${message.eventType}:${message.aggregateId}:${message.id}`);
}

function isProcessed(message: OutboxMessage): boolean {
  return processedOutbox.has(`${message.eventType}:${message.aggregateId}:${message.id}`);
}

// --- built-in handlers (side-effect stubs: PDF, notifications, provider poll) ---

/** Generate PDF for a posted invoice and store/attach it. */
register("invoice.posted", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { number?: string; total?: unknown };
  console.log(`[worker] generating PDF for invoice ${p.number ?? m.aggregateId}`);
  // In production: render PDF via template engine, upload to object storage,
  // create attachment record, emit notification if configured.
  markProcessed(m);
});

/** Index a posted supplier bill for search and GST workpapers. */
register("bill.posted", async (m) => {
  if (isProcessed(m)) return;
  console.log(`[worker] indexing supplier bill ${m.aggregateId}`);
  // In production: update search index, refresh materialized GST views.
  markProcessed(m);
});

/** Queue reconciliation for a newly confirmed receipt. */
register("receipt.confirmed", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { amount?: { toString(): string } };
  console.log(`[worker] queueing reconciliation for receipt ${m.aggregateId} (${p.amount?.toString() ?? "?"})`);
  // In production: enqueue a reconciliation job that matches against open invoices,
  // creates allocation suggestions, and emits a webhook if auto-allocation rules match.
  markProcessed(m);
});

/** Refresh read models / materialized views after a journal is posted. */
register("journal.posted", async (m) => {
  if (isProcessed(m)) return;
  console.log(`[worker] journal ${m.aggregateId} posted (refresh read models)`);
  // In production: refresh cached account balances, party balances, stock values.
  markProcessed(m);
});

/** Send invoice via email/WhatsApp when sharing is triggered. */
register("invoice.shared", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { number?: string; channel?: string; recipient?: string };
  console.log(`[worker] sending invoice ${p.number ?? m.aggregateId} via ${p.channel ?? "email"} to ${p.recipient ?? "customer"}`);
  // In production: render PDF, deliver via configured channel, record delivery status.
  markProcessed(m);
});

/** Process a provider webhook event (Razorpay, etc.). */
register("provider.webhook", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { event?: string; paymentId?: string; status?: string };
  console.log(`[worker] processing provider webhook ${p.event ?? "unknown"} for payment ${p.paymentId ?? "?"}`);
  // In production: verify signature, map to business, update payment request,
  // record receipt, create allocations if reference matches.
  // This handler is called by the webhook ingestion endpoint after signature verification.
  markProcessed(m);
});

/** Poll provider for stale payment requests (recovery). */
register("provider.poll", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { providerAccountId?: string; since?: string };
  console.log(`[worker] polling provider ${p.providerAccountId ?? "default"} for payments since ${p.since ?? "start"}`);
  // In production: call provider API for payments since last poll, process new events,
  // update payment requests, handle timeouts and unknown outcomes.
  markProcessed(m);
});

/** Process a settlement report from the provider (CSV/API). */
register("provider.settlement", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { providerAccountId?: string; reference?: string; period?: string };
  console.log(`[worker] processing provider settlement ${p.reference ?? "?"} for ${p.providerAccountId ?? "default"}`);
  // In production: parse CSV/API, create settlement record, match against gross receipts,
  // record fees/tax, queue bank reconciliation.
  markProcessed(m);
});

/** Process an imported bank statement file. */
register("bank.statement.imported", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { bankAccountId?: string; rowCount?: number; contentHash?: string };
  console.log(`[worker] processing bank statement import ${m.aggregateId} (${p.rowCount ?? 0} rows)`);
  // In production: run matching engine (exact ref + amount, then fuzzy),
  // create suggestions for review, auto-match high-confidence rows.
  markProcessed(m);
});

/** Generate periodic GST snapshot (GSTR-1, GSTR-3B). */
register("gst.snapshot.prepare", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { periodKey?: string; kind?: "GSTR1" | "GSTR3B" };
  console.log(`[worker] preparing ${p.kind ?? "GSTR-1"} snapshot for period ${p.periodKey ?? "current"}`);
  // In production: compute registers from source documents, persist snapshot,
  // queue for accountant review, optionally export CSV/JSON.
  markProcessed(m);
});

/** Send notification for overdue invoices, payment failures, etc. */
register("notification.send", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { type?: string; recipient?: string; data?: Record<string, unknown> };
  console.log(`[worker] sending notification ${p.type ?? "generic"} to ${p.recipient ?? "?"}`);
  // In production: render template, send via channel (email, WhatsApp, SMS),
  // track delivery status, respect opt-out preferences.
  markProcessed(m);
});

/** Export report to CSV/Excel/PDF for download. */
register("report.export", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { report?: string; format?: "csv" | "xlsx" | "pdf"; params?: Record<string, unknown> };
  console.log(`[worker] exporting ${p.report ?? "report"} as ${p.format ?? "csv"}`);
  // In production: run report query against read model, serialize, upload,
  // create signed download URL, audit export access.
  markProcessed(m);
});

/** Process an import batch (opening balances, Tally, CSV). */
register("import.batch.commit", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { importType?: "opening" | "tally" | "bank" | "catalogue"; batchId?: string };
  console.log(`[worker] committing ${p.importType ?? "import"} batch ${p.batchId ?? m.aggregateId}`);
  // In production: validate staged rows, preview totals, create accounts/parties/items,
  // post journals, reconcile control accounts.
  markProcessed(m);
});

/** Retry a failed job after backoff. */
register("job.retry", async (m) => {
  if (isProcessed(m)) return;
  const p = m.payload as { originalEventType?: string; attempts?: number };
  console.log(`[worker] retrying ${p.originalEventType ?? "job"} (attempt ${p.attempts ?? 1})`);
  // In production: re-dispatch original message with incremented attempt count,
  // apply exponential backoff, dead-letter after max attempts.
  markProcessed(m);
});