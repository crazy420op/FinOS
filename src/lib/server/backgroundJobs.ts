import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { OutboxMessage } from "@finos/domain";
import { pg } from "./pg";
import { authPool } from "./authDb";
import { loadWorkspace, runCommand } from "./workspace";
import { loadBusinessView, type Permission } from "./auth";
import { buildUiSnapshot } from "./uiSnapshot";
import { attachInvoiceIrns } from "./invoiceIrns";
import { buildInvoicePdf } from "./invoicePdf";
import {
  InputError,
  idempotencyReplay,
  requestHash,
} from "./commands";

/**
 * Every background job kind this API produces or serves. Keep this list and
 * the event/permission mappings below exhaustive: a new kind must not fall
 * through to another kind's read permission.
 */
export const JOB_KINDS = ["INVOICE_PDF", "REMINDER", "GST_SNAPSHOT"] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export type JobStatus = "queued" | "running" | "completed" | "failed" | "dead";

/** The transactional-outbox event type executed for each job kind. */
const JOB_EVENT_TYPES: Readonly<Record<JobKind, string>> = {
  INVOICE_PDF: "worker.invoice.pdf",
  REMINDER: "worker.reminder.send",
  GST_SNAPSHOT: "worker.gst.snapshot",
};

function assertNever(value: never): never {
  throw new Error(`Unhandled job kind: ${String(value)}`);
}

export function isJobKind(value: string): value is JobKind {
  return (JOB_KINDS as readonly string[]).includes(value);
}

export function jobEventType(kind: JobKind): string {
  switch (kind) {
    case "INVOICE_PDF":
      return JOB_EVENT_TYPES.INVOICE_PDF;
    case "REMINDER":
      return JOB_EVENT_TYPES.REMINDER;
    case "GST_SNAPSHOT":
      return JOB_EVENT_TYPES.GST_SNAPSHOT;
    default:
      return assertNever(kind);
  }
}

/** The kind served for an outbox event, or null when this API does not serve it. */
export function jobKindForEventType(eventType: string): JobKind | null {
  switch (eventType) {
    case JOB_EVENT_TYPES.INVOICE_PDF:
      return "INVOICE_PDF";
    case JOB_EVENT_TYPES.REMINDER:
      return "REMINDER";
    case JOB_EVENT_TYPES.GST_SNAPSHOT:
      return "GST_SNAPSHOT";
    default:
      return null;
  }
}

/** Permission required to produce (queue) a job kind. */
export function jobProducerPermission(kind: JobKind): Permission {
  switch (kind) {
    case "INVOICE_PDF":
      return "sales.draft";
    case "REMINDER":
      return "collect.record";
    case "GST_SNAPSHOT":
      return "gst.prepare";
    default:
      return assertNever(kind);
  }
}

/** Permission required to read a job's status and artifact. */
export function jobReadPermission(kind: JobKind): Permission {
  switch (kind) {
    case "INVOICE_PDF":
      return "sales.view";
    case "REMINDER":
      return "collect.view";
    case "GST_SNAPSHOT":
      return "gst.view";
    default:
      return assertNever(kind);
  }
}

/**
 * Queue result. Discriminated so invoice-scoped kinds keep their invoiceId
 * while GST snapshot jobs identify the requested period and never invent an
 * invoice identity.
 */
export type QueueJobResult =
  | {
      jobId: string;
      kind: "INVOICE_PDF" | "REMINDER";
      status: "queued";
      invoiceId: string;
      createdAt: string;
    }
  | {
      jobId: string;
      kind: "GST_SNAPSHOT";
      status: "queued";
      /** GST jobs are period-scoped and never invent an invoice identity. */
      invoiceId?: never;
      snapshotKind: "GSTR1" | "GSTR3B";
      from: string;
      to: string;
      createdAt: string;
    };

export type InvoiceQueueJobResult = Extract<QueueJobResult, { kind: "INVOICE_PDF" | "REMINDER" }>;
export type GstSnapshotQueueJobResult = Extract<QueueJobResult, { kind: "GST_SNAPSHOT" }>;

export interface JobRecord {
  id: string;
  businessId: string;
  kind: JobKind;
  status: JobStatus;
  aggregateId: string;
  attempts: number;
  maxAttempts: number;
  lastErrorCode: string | null;
  artifactAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface JobArtifactRecord {
  contentType: string;
  byteSize: number;
  data: Buffer;
  filename: string;
  createdAt: string;
}

export interface ExecuteJobResult {
  jobId: string;
  status: "completed";
  byteSize: number;
  filename: string;
  reused: boolean;
  /** REMINDER only: delivery skipped without messaging (invoice settled/cancelled or recipient missing). */
  skipped?: boolean;
  /** REMINDER only: provider accepted the message (never implies delivered). */
  accepted?: boolean;
  /** REMINDER only: provider reference from the accepted response. */
  providerRef?: string | null;
  /** GST_SNAPSHOT only: the durable snapshot created or replayed for this job. */
  snapshotId?: string;
}

export class JobNotFoundError extends Error {
  constructor(message = "Job not found") {
    super(message);
    this.name = "JobNotFoundError";
  }
}

export class JobArtifactTooLargeError extends Error {
  constructor() { super("The generated artifact exceeds the 10 MiB download limit."); this.name = "JobArtifactTooLargeError"; }
}

export class JobFencedOutError extends Error {
  constructor(message = "Job execution fenced out: lease expired or claim token superseded") {
    super(message);
    this.name = "JobFencedOutError";
  }
}

export class JobConflictError extends Error {
  constructor(message = "Job is not in RUNNING status") {
    super(message);
    this.name = "JobConflictError";
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(str: string): boolean {
  return UUID_REGEX.test(str);
}

/** Outbox row relevant to a claimed job (server-side payload source of truth). */
export interface JobOutboxRow {
  id: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
}

export interface JobClaimCheck {
  alreadyCompleted: boolean;
  byteSize: number;
  filename: string;
  outbox: JobOutboxRow | null;
}

/**
 * Verify job fencing independently in the DB without holding locks or
 * transactions:
 * 1. The job must exist in outbox with a RUNNING delivery row.
 * 2. The claim token must match and the lease must still be unexpired.
 * 3. The event type must match what the caller executes.
 * An existing artifact is only honored AFTER fencing validates the current
 * claim — a stale artifact can never bypass an expired/superseded claim.
 * Callers must pass `client` from `pg().withBusiness(...)` so RLS applies.
 */
export async function verifyJobClaim(
  client: PoolClient,
  businessId: string,
  jobId: string,
  claimToken: string,
  expectedEventType: string,
): Promise<JobClaimCheck> {
  // 1. Existing artifact check (reuse decision happens after fencing below)
  const existing = await client.query(
    `SELECT byte_size, filename FROM finos.worker_artifacts WHERE business_id = $1 AND job_id = $2`,
    [businessId, jobId],
  );

  // 2. Outbox + delivery fencing state
  const res = await client.query(
    `SELECT
       o.id,
       o.aggregate_type,
       o.aggregate_id,
       o.event_type,
       o.payload,
       d.status,
       d.claim_token,
       d.lease_until,
       (d.lease_until > clock_timestamp()) AS lease_valid
     FROM finos.outbox o
     JOIN finos.outbox_delivery d
       ON d.business_id = o.business_id AND d.id = o.id
     WHERE o.business_id = $1 AND o.id = $2`,
    [businessId, jobId],
  );

  if (res.rows.length === 0) {
    throw new JobNotFoundError(`Job ${jobId} not found`);
  }

  const row = res.rows[0];

  if (row.status !== "RUNNING") {
    throw new JobConflictError(`Job ${jobId} is not in RUNNING status (current: ${row.status})`);
  }

  if (row.claim_token !== claimToken) {
    throw new JobFencedOutError(`Claim token mismatch for job ${jobId}`);
  }

  if (!row.lease_valid) {
    throw new JobFencedOutError(`Lease has expired for job ${jobId}`);
  }

  if (row.event_type !== expectedEventType) {
    throw new InputError(`Unsupported event type: ${row.event_type}`);
  }

  if (existing.rows.length > 0) {
    return {
      alreadyCompleted: true,
      byteSize: Number(existing.rows[0].byte_size),
      filename: existing.rows[0].filename as string,
      outbox: null,
    };
  }

  return {
    alreadyCompleted: false,
    byteSize: 0,
    filename: "",
    outbox: {
      id: row.id as string,
      aggregateId: row.aggregate_id as string,
      eventType: row.event_type as string,
      payload: row.payload,
    },
  };
}

export interface PersistJobArtifactOptions {
  businessId: string;
  jobId: string;
  claimToken: string;
  contentType: string;
  byteSize: number;
  data: Buffer;
  filename: string;
}

export interface PersistedJobArtifact {
  reused: boolean;
  byteSize: number;
  filename: string;
}

/**
 * Persist a job artifact atomically into finos.worker_artifacts, re-checking
 * the fencing token and lease in the same INSERT ... SELECT. The existing
 * artifact (if any) is only reused after the fallback re-validates the same
 * claim token and an unexpired lease: a stale or expired worker that lost the
 * job must never receive the winner's artifact. The delivery row is NOT
 * acknowledged here (the lease owner acks separately).
 */
export async function persistJobArtifact(
  client: PoolClient,
  options: PersistJobArtifactOptions,
): Promise<PersistedJobArtifact> {
  const { businessId, jobId, claimToken, contentType, byteSize, data, filename } = options;
  if (data.byteLength > 10 * 1024 * 1024 || byteSize > 10 * 1024 * 1024) throw new JobArtifactTooLargeError();

  const insertRes = await client.query(
    `INSERT INTO finos.worker_artifacts (
       business_id,
       job_id,
       content_type,
       byte_size,
       artifact_data,
       filename,
       created_at
     )
     SELECT
       d.business_id,
       d.id,
       $7,
       $3,
       $4,
       $5,
       now()
     FROM finos.outbox_delivery d
     WHERE d.business_id = $1
       AND d.id = $2
       AND d.status = 'RUNNING'
       AND d.claim_token = $6
       AND d.lease_until > clock_timestamp()
     ON CONFLICT (business_id, job_id) DO NOTHING
     RETURNING job_id`,
    [businessId, jobId, byteSize, data, filename, claimToken, contentType],
  );

  if ((insertRes.rowCount ?? 0) > 0) {
    return { reused: false, byteSize, filename };
  }

  // The insert was skipped because either the artifact already exists or this
  // claim is no longer the lease owner. Re-validate fencing and read the
  // artifact in one statement so an artifact stored by the winning attempt is
  // never reused by a stale or expired claimant.
  const fallback = await client.query(
    `SELECT a.byte_size, a.filename
     FROM finos.outbox_delivery d
     LEFT JOIN finos.worker_artifacts a
       ON a.business_id = d.business_id AND a.job_id = d.id
     WHERE d.business_id = $1
       AND d.id = $2
       AND d.status = 'RUNNING'
       AND d.claim_token = $3
       AND d.lease_until > clock_timestamp()`,
    [businessId, jobId, claimToken],
  );

  const row = fallback.rows[0];
  if (!row) {
    throw new JobFencedOutError(
      `Worker was fenced out: claim lease expired or token was superseded before artifact insert`,
    );
  }

  if (row.byte_size === null || row.byte_size === undefined) {
    // The claim is still current but the conflicting artifact disappeared
    // between the INSERT and this read. Do not claim success without bytes.
    throw new JobFencedOutError(
      `Artifact conflict for job ${jobId} without a readable stored artifact`,
    );
  }

  return {
    reused: true,
    byteSize: Number(row.byte_size),
    filename: row.filename as string,
  };
}

/**
 * Enqueue an invoice PDF background job into the outbox atomically with idempotency tracking.
 */
export async function queueInvoicePdfJob(options: {
  businessId: string;
  invoiceId: string;
  idempotencyKey: string;
  expectedVersion: bigint;
  actorId?: string;
  body: Record<string, unknown>;
}): Promise<{ data: InvoiceQueueJobResult; version: string; replayed: boolean }> {
  const { businessId, invoiceId, idempotencyKey, expectedVersion, actorId, body } = options;

  const outcome = await runCommand(
    businessId,
    expectedVersion,
    (workspace) => {
      const inv =
        workspace.store.getInvoice(businessId, invoiceId) ??
        workspace.store.findInvoiceByNumber(businessId, invoiceId);
      if (!inv) {
        throw new InputError(`Invoice ${invoiceId} not found`);
      }

      const execute = (): InvoiceQueueJobResult => {
        const jobId = randomUUID();
        const now = new Date().toISOString();
        const message: OutboxMessage = {
          id: jobId,
          businessId,
          aggregateType: "invoice",
          aggregateId: inv.id,
          eventType: "worker.invoice.pdf",
          payload: {
            actorId: actorId ?? null,
            queuedAt: now,
          },
          createdAt: now,
        };

        workspace.store.appendOutbox(message);

        return {
          jobId,
          kind: "INVOICE_PDF",
          status: "queued",
          invoiceId: inv.id,
          createdAt: now,
        };
      };

      return workspace.services.idempotency.run(
        businessId,
        "job.queue",
        idempotencyKey,
        requestHash(body),
        execute,
      );
    },
    idempotencyReplay("job.queue", idempotencyKey, body),
  );

  return {
    data: outcome.result.result,
    version: outcome.version.toString(),
    replayed: outcome.result.replayed,
  };
}

/**
 * Retrieve honest job status for a business, ensuring no token exposure.
 */
export async function getJobStatus(
  businessId: string,
  jobId: string,
): Promise<JobRecord | null> {
  return pg().withBusiness(businessId, async (client) => {
    // 1. Check outbox (job kinds this API serves; other event types are hidden)
    const servedEventTypes = JOB_KINDS.map(jobEventType);
    const outboxRes = await client.query(
      `SELECT id, aggregate_type, aggregate_id, event_type, created_at
       FROM finos.outbox
       WHERE business_id = $1 AND id = $2
         AND event_type = ANY($3::text[])`,
      [businessId, jobId, servedEventTypes],
    );

    if (outboxRes.rows.length === 0) {
      return null;
    }

    const outbox = outboxRes.rows[0];
    const kind = jobKindForEventType(outbox.event_type as string);
    if (!kind) {
      return null;
    }

    // 2. Check delivery table
    const deliveryRes = await client.query(
      `SELECT status, attempts, max_attempts, lease_until, available_at, last_error_code, updated_at
       FROM finos.outbox_delivery
       WHERE business_id = $1 AND id = $2`,
      [businessId, jobId],
    );

    // 3. Check artifact availability
    const artifactRes = await client.query(
      `SELECT 1 FROM finos.worker_artifacts WHERE business_id = $1 AND job_id = $2`,
      [businessId, jobId],
    );

    const artifactAvailable = (artifactRes.rowCount ?? 0) > 0;
    const delivery = deliveryRes.rows[0];

    let status: JobStatus = "queued";
    let attempts = 0;
    let maxAttempts = 5;
    let lastErrorCode: string | null = null;
    let updatedAt = outbox.created_at;

    if (delivery) {
      attempts = Number(delivery.attempts ?? 0);
      maxAttempts = Number(delivery.max_attempts ?? 5);
      lastErrorCode = delivery.last_error_code ?? null;
      updatedAt = delivery.updated_at ?? outbox.created_at;

      if (delivery.status === "DONE") {
        status = "completed";
      } else if (delivery.status === "DEAD") {
        status = "dead";
      } else if (delivery.status === "RUNNING") {
        const leaseExpired = delivery.lease_until
          ? new Date(delivery.lease_until).getTime() <= Date.now()
          : true;
        status = leaseExpired ? (attempts >= maxAttempts ? "dead" : "failed") : "running";
      } else if (delivery.status === "PENDING") {
        status = attempts > 0 ? "failed" : "queued";
      }
    }

    return {
      id: outbox.id,
      businessId,
      kind,
      status,
      aggregateId: outbox.aggregate_id,
      attempts,
      maxAttempts,
      lastErrorCode,
      artifactAvailable,
      createdAt: outbox.created_at instanceof Date ? outbox.created_at.toISOString() : String(outbox.created_at),
      updatedAt: updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt),
    };
  });
}

/**
 * Retrieve binary artifact for a job, business-scoped.
 */
export async function getJobArtifact(
  businessId: string,
  jobId: string,
): Promise<JobArtifactRecord | null> {
  return pg().withBusiness(businessId, async (client) => {
    const res = await client.query(
      `SELECT content_type, byte_size, artifact_data, filename, created_at
       FROM finos.worker_artifacts
       WHERE business_id = $1 AND job_id = $2`,
      [businessId, jobId],
    );

    if (res.rows.length === 0) {
      return null;
    }

    const row = res.rows[0];
    return {
      contentType: row.content_type,
      byteSize: Number(row.byte_size),
      data: Buffer.from(row.artifact_data),
      filename: row.filename,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    };
  });
}

/**
 * Execute invoice PDF background job:
 * 1. Independently loads outbox and delivery record to verify RUNNING status, claim token, and unexpired lease.
 * 2. Checks if artifact already exists (idempotent reuse).
 * 3. Renders real PDF via buildInvoicePdf without holding any DB transaction or lock.
 * 4. Persists artifact atomically into finos.worker_artifacts checking fencing token and lease again.
 * 5. Returns completed status without acknowledging delivery (CLI consumer acks).
 */
export async function executeInvoicePdfJob(
  businessId: string,
  jobId: string,
  claimToken: string,
): Promise<ExecuteJobResult> {
  if (!isValidUuid(claimToken)) {
    throw new InputError("claimToken must be a valid UUID");
  }

  // Phase 1: Verify fencing and claim state independently in DB without holding locks
  const check = await pg().withBusiness(businessId, (client) =>
    verifyJobClaim(client, businessId, jobId, claimToken, jobEventType("INVOICE_PDF")),
  );

  if (check.alreadyCompleted) {
    return {
      jobId,
      status: "completed",
      byteSize: check.byteSize,
      filename: check.filename,
      reused: true,
    };
  }

  const outbox = check.outbox!;

  // Phase 2: Render PDF using buildInvoicePdf without DB locks held
  const workspace = await loadWorkspace(businessId);
  const business = await loadBusinessView(businessId);
  const state = buildUiSnapshot(workspace, business);
  await attachInvoiceIrns(state, businessId);

  const inv = state.invoices.find(
    (i) => i.id === outbox.aggregateId || i.number === outbox.aggregateId,
  );
  if (!inv) {
    throw new InputError(`Invoice ${outbox.aggregateId} not found in workspace`);
  }

  const party = state.parties.find((p) => p.id === inv.partyId);
  if (!party) {
    throw new InputError(`Party for invoice ${inv.number} not found`);
  }

  let upiId = business.upiId ?? "";
  if (!upiId) {
    try {
      const upiRes = await authPool().query(
        "SELECT upi_id FROM finos.businesses WHERE id = $1",
        [businessId],
      );
      upiId = upiRes.rows[0]?.upi_id ?? "";
    } catch {
      // Fallback to empty upiId if authPool is unavailable
      upiId = "";
    }
  }

  const pdfBuffer = await buildInvoicePdf({
    invoice: inv,
    party,
    business: state.business,
    upiId,
  });

  const byteSize = pdfBuffer.byteLength;
  if (byteSize > 10 * 1024 * 1024) {
    throw new JobArtifactTooLargeError();
  }

  const sanitizedNumber = inv.number.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filename = `${sanitizedNumber}.pdf`;

  // Phase 3: Persist artifact atomically checking fencing token and lease validity
  const persisted = await pg().withBusiness(businessId, (client) =>
    persistJobArtifact(client, {
      businessId,
      jobId,
      claimToken,
      contentType: "application/pdf",
      byteSize,
      data: pdfBuffer,
      filename,
    }),
  );

  return {
    jobId,
    status: "completed",
    byteSize: persisted.reused ? persisted.byteSize : byteSize,
    filename: persisted.reused ? persisted.filename : filename,
    reused: persisted.reused,
  };
}
