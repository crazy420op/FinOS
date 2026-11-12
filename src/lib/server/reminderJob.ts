import { randomUUID } from "node:crypto";
import type { OutboxMessage } from "@finos/domain";
import { pg } from "./pg";
import { loadWorkspace, runCommand, type Workspace } from "./workspace";
import {
  isValidUuid,
  JobConflictError,
  JobFencedOutError,
  persistJobArtifact,
  verifyJobClaim,
  type ExecuteJobResult,
  type QueueJobResult,
} from "./backgroundJobs";
import {
  dispatchMsg91Reminder,
  dispatchWhatsAppReminder,
  getMsg91Config,
  getWhatsAppConfig,
  ReminderAmbiguousOutcomeError,
  ReminderRejectionError,
  type EnvLike,
  type ReminderChannel,
  type ReminderPayloadData,
} from "./reminderProvider";
import {
  idempotencyReplay,
  InputError,
  requestHash,
} from "./commands";

// Re-export provider error types so callers of the reminder execution API
// (routes, workers) can catch typed errors from a single module.
export {
  ReminderAmbiguousOutcomeError,
  ReminderConfigError,
  ReminderRejectionError,
} from "./reminderProvider";

export class ReminderRecoveryNeededError extends JobConflictError {
  public readonly code = "RECOVERY_NEEDED";
  constructor(message: string) {
    super(message);
    this.name = "ReminderRecoveryNeededError";
  }
}

export function computeInvoiceBalancePaise(workspace: Workspace, invoiceId: string): bigint {
  const snapshot = workspace.store.snapshot();
  const inv =
    workspace.store.getInvoice(workspace.businessId, invoiceId) ??
    workspace.store.findInvoiceByNumber(workspace.businessId, invoiceId);

  if (!inv) {
    return BigInt(0);
  }

  let allocatedPaise = BigInt(0);
  for (const allocation of snapshot.allocations) {
    if (!allocation.reversedByAllocationId && allocation.targetType === "INVOICE" && allocation.targetId === inv.id) {
      allocatedPaise += allocation.amount.paise;
    }
  }

  let creditedPaise = BigInt(0);
  for (const note of snapshot.creditNotes) {
    if (note.status === "POSTED" && note.invoiceId === inv.id) {
      creditedPaise += note.totals.total.paise;
    }
  }

  return inv.totals.total.paise - allocatedPaise - creditedPaise;
}

/**
 * Queue a reminder background job into the outbox atomically.
 * Server sources canonical invoice, party, phone, balance; the client body is
 * used only to select WHAT to send (kind, invoiceId, channel) — never financial
 * values, message text, or recipients.
 */
export async function queueReminderJob(options: {
  businessId: string;
  invoiceId: string;
  channel: ReminderChannel;
  idempotencyKey: string;
  expectedVersion: bigint;
  actorId?: string;
  body: Record<string, unknown>;
}): Promise<{ data: QueueJobResult; version: string; replayed: boolean }> {
  const { businessId, invoiceId, channel, idempotencyKey, expectedVersion, actorId, body } = options;

  if (channel !== "WHATSAPP" && channel !== "SMS") {
    throw new InputError(`channel must be WHATSAPP or SMS (received: ${channel})`);
  }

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

      if (inv.status !== "POSTED") {
        throw new InputError(`Invoice ${inv.number} must be in POSTED status (current: ${inv.status})`);
      }

      const balancePaise = computeInvoiceBalancePaise(workspace, inv.id);
      if (balancePaise <= BigInt(0)) {
        throw new InputError(`Invoice ${inv.number} is already paid or credited; balance is 0`);
      }

      const party = workspace.store.getParty(businessId, inv.buyerPartyId);
      if (!party) {
        throw new InputError(`Buyer party for invoice ${inv.number} not found`);
      }

      const phone = party.phone?.trim();
      if (!phone) {
        throw new InputError(`Party ${party.name} does not have a phone number configured`);
      }

      const execute = (): QueueJobResult => {
        const jobId = randomUUID();
        const now = new Date().toISOString();

        const message: OutboxMessage = {
          id: jobId,
          businessId,
          aggregateType: "invoice",
          aggregateId: inv.id,
          eventType: "worker.reminder.send",
          payload: {
            invoiceId: inv.id,
            invoiceNumber: inv.number,
            channel,
            partyId: party.id,
            partyName: party.name,
            recipientPhone: phone,
            totalPaise: inv.totals.total.paise.toString(),
            balancePaise: balancePaise.toString(),
            dueDate: inv.dueDate ? String(inv.dueDate) : null,
            actorId: actorId ?? null,
            queuedAt: now,
          },
          createdAt: now,
        };

        workspace.store.appendOutbox(message);

        return {
          jobId,
          kind: "REMINDER",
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

interface ReminderReceiptArgs {
  jobId: string;
  channel: ReminderChannel;
  providerKind: string;
  invoiceId: string;
  invoiceNumber: string;
  balancePaise: string;
  recipientPhone: string;
  partyId: string | null;
  partyName: string;
  dueDate: string | null;
}

/**
 * The canonical values actually handed to the provider for one dispatch
 * attempt. Stored in reminder_dispatches.request_payload before the network
 * call so a receipt rebuilt later describes what was really sent rather than
 * whatever the workspace happens to look like at rebuild time.
 */
interface ReminderDispatchMetadata {
  invoiceId: string;
  invoiceNumber: string;
  partyId: string | null;
  partyName: string;
  recipientPhone: string;
  balancePaise: string;
  dueDate: string | null;
  skipReason?: string;
}

/** Parse the JSONB request_payload we wrote; tolerate legacy string values. */
function parseStoredDispatchMetadata(raw: unknown): Partial<ReminderDispatchMetadata> | null {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const metadata: Partial<ReminderDispatchMetadata> = {};
  if (typeof record.invoiceId === "string") metadata.invoiceId = record.invoiceId;
  if (typeof record.invoiceNumber === "string") metadata.invoiceNumber = record.invoiceNumber;
  if (typeof record.partyId === "string" || record.partyId === null) metadata.partyId = record.partyId;
  if (typeof record.partyName === "string") metadata.partyName = record.partyName;
  if (typeof record.recipientPhone === "string") metadata.recipientPhone = record.recipientPhone;
  if (typeof record.balancePaise === "string") metadata.balancePaise = record.balancePaise;
  if (typeof record.dueDate === "string" || record.dueDate === null) metadata.dueDate = record.dueDate;
  if (typeof record.skipReason === "string") metadata.skipReason = record.skipReason;
  return metadata;
}

/** Queue-time values: historical fallback for rows written before request_payload. */
function queuedDispatchMetadata(
  payload: Record<string, unknown>,
  invoiceId: string,
): ReminderDispatchMetadata {
  return {
    invoiceId,
    invoiceNumber:
      typeof payload.invoiceNumber === "string" ? payload.invoiceNumber : invoiceId,
    partyId: typeof payload.partyId === "string" ? payload.partyId : null,
    partyName: typeof payload.partyName === "string" ? payload.partyName : "Customer",
    recipientPhone:
      typeof payload.recipientPhone === "string" ? payload.recipientPhone.trim() : "",
    balancePaise: typeof payload.balancePaise === "string" ? payload.balancePaise : "0",
    dueDate: typeof payload.dueDate === "string" ? payload.dueDate : null,
  };
}

/**
 * Rebuild metadata from the ledger, falling back only to the queue-time outbox
 * payload. Current workspace values must never rewrite the history of an
 * attempt that already reached the provider.
 */
function historicalDispatchMetadata(
  stored: Partial<ReminderDispatchMetadata> | null,
  payload: Record<string, unknown>,
  invoiceId: string,
): ReminderDispatchMetadata {
  const queued = queuedDispatchMetadata(payload, invoiceId);
  return {
    invoiceId: stored?.invoiceId ?? queued.invoiceId,
    invoiceNumber: stored?.invoiceNumber ?? queued.invoiceNumber,
    partyId: stored && "partyId" in stored ? (stored.partyId ?? null) : queued.partyId,
    partyName: stored?.partyName ?? queued.partyName,
    recipientPhone: stored?.recipientPhone ?? queued.recipientPhone,
    balancePaise: stored?.balancePaise ?? queued.balancePaise,
    dueDate: stored && "dueDate" in stored ? (stored.dueDate ?? null) : queued.dueDate,
    skipReason: stored?.skipReason,
  };
}

/** Exact BigInt paise formatting; never converts the amount through Number. */
function formatPaiseExact(paise: bigint): string {
  const negative = paise < BigInt(0);
  const magnitude = negative ? -paise : paise;
  const rupees = magnitude / BigInt(100);
  const fraction = (magnitude % BigInt(100)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${rupees.toString()}.${fraction}`;
}

function receiptArgsFromMetadata(
  metadata: ReminderDispatchMetadata,
  context: { jobId: string; channel: ReminderChannel; providerKind: string },
): ReminderReceiptArgs {
  return {
    jobId: context.jobId,
    channel: context.channel,
    providerKind: context.providerKind,
    invoiceId: metadata.invoiceId,
    invoiceNumber: metadata.invoiceNumber,
    balancePaise: metadata.balancePaise,
    recipientPhone: metadata.recipientPhone,
    partyId: metadata.partyId,
    partyName: metadata.partyName,
    dueDate: metadata.dueDate,
  };
}

function skipReceiptData(args: ReminderReceiptArgs & { reason: string }): Record<string, unknown> {
  return {
    jobId: args.jobId,
    kind: "REMINDER",
    channel: args.channel,
    provider: args.providerKind,
    status: "skipped",
    reason: args.reason,
    invoiceId: args.invoiceId,
    invoiceNumber: args.invoiceNumber,
    partyId: args.partyId,
    partyName: args.partyName,
    balancePaise: args.balancePaise,
    recipientPhone: args.recipientPhone || "unknown",
    dueDate: args.dueDate,
    skippedAt: new Date().toISOString(),
  };
}

function acceptedReceiptData(args: ReminderReceiptArgs & { providerRef: string }): Record<string, unknown> {
  return {
    jobId: args.jobId,
    kind: "REMINDER",
    channel: args.channel,
    provider: args.providerKind,
    // Provider acceptance is NOT delivery: 'delivered' requires the provider
    // status webhook, which this API does not consume.
    status: "accepted",
    providerRef: args.providerRef,
    invoiceId: args.invoiceId,
    invoiceNumber: args.invoiceNumber,
    partyId: args.partyId,
    partyName: args.partyName,
    balancePaise: args.balancePaise,
    recipientPhone: args.recipientPhone || "unknown",
    dueDate: args.dueDate,
    dispatchedAt: new Date().toISOString(),
  };
}

/**
 * Execute a reminder background job:
 * 1. Verifies fencing and the unexpired claim token via verifyJobClaim
 *    (outbox_delivery is the single source of truth for claim state).
 * 2. Validates the outbox payload channel. Provider configuration is required
 *    only for a new attempt, before writing SENDING or touching the network;
 *    accepted/skip receipt recovery never requires provider credentials.
 * 3. Re-checks the current posted invoice, balance, buyer party and phone in
 *    the workspace (settled/cancelled/missing recipient => skipped receipt,
 *    never a message). Current party values are canonical for delivery, not
 *    the values copied into the queued payload.
 * 4. In one atomic ledger transaction: records the durable attempt and its
 *    canonical request metadata (finos.reminder_dispatches.request_payload,
 *    committed BEFORE the external request), re-checks the current claim after
 *    any lock wait, or returns the prior state:
 *      - ACCEPTED            => receipt rehydrated from stored dispatch values, no resend
 *      - SKIPPED             => terminal: receipt rehydrated with the original reason, no resend
 *      - SENDING / UNKNOWN   => ReminderRecoveryNeededError (typed, no resend)
 *      - REJECTED            => CAS to SENDING with a fresh unique attempt token
 *      - no row              => INSERT SENDING with a fresh unique attempt token
 * 5. Calls the provider adapter (WhatsApp Cloud approved template / MSG91 Flow).
 * 6. Completes the attempt record with CAS on attempt_token: the original
 *    attempt owner may finish its record even if the job lease expired, so a
 *    late-accepted providerRef is never lost and can never be overwritten by
 *    another attempt. Rebuilt receipts retain the recipient, party and balance
 *    actually recorded for that attempt.
 * 7. Persists the JSON receipt in worker_artifacts with status 'accepted'
 *    (never 'delivered' — that requires a status webhook this API does not run).
 */
export async function executeReminderJob(
  businessId: string,
  jobId: string,
  claimToken: string,
  options?: {
    fetchFn?: typeof fetch;
    env?: EnvLike;
  },
): Promise<ExecuteJobResult> {
  if (!isValidUuid(claimToken)) {
    throw new InputError("claimToken must be a valid UUID");
  }

  // Phase 1: Verify fencing and claim state independently in DB
  const check = await pg().withBusiness(businessId, (client) =>
    verifyJobClaim(client, businessId, jobId, claimToken, "worker.reminder.send"),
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
  const payload = (outbox.payload ?? {}) as Record<string, unknown>;

  const rawChannel = payload.channel;
  if (rawChannel !== "WHATSAPP" && rawChannel !== "SMS") {
    throw new InputError(`Outbox payload has unsupported reminder channel: ${String(rawChannel)}`);
  }
  const channel: ReminderChannel = rawChannel;
  const providerKind = channel === "WHATSAPP" ? "WHATSAPP_CLOUD" : "MSG91";

  // Configuration is only needed for a NEW dispatch, not replaying a durable
  // acceptance or skip receipt after credentials have changed or been removed.
  const env = options?.env ?? process.env;
  let whatsappConfig: ReturnType<typeof getWhatsAppConfig> | null = null;
  let msg91Config: ReturnType<typeof getMsg91Config> | null = null;

  // Phase 3: Re-check current posted invoice, balance and recipient at delivery
  const workspace = await loadWorkspace(businessId);
  const currentInv =
    workspace.store.getInvoice(businessId, outbox.aggregateId) ??
    workspace.store.findInvoiceByNumber(businessId, outbox.aggregateId);

  const currentBalancePaise = computeInvoiceBalancePaise(workspace, outbox.aggregateId);
  const isCancelled = !currentInv || currentInv.status === "CANCELLED";
  const isSettled = currentBalancePaise <= BigInt(0);

  // Recipient and party are canonical delivery-time values from the current
  // workspace party, never stale values copied into the queued payload. A
  // corrected phone/name must be used, and a removed phone must block sending.
  // When a cancelled invoice is gone, the queued party id still locates the
  // current party for an informative skip receipt (no message is sent).
  const partyIdForLookup =
    currentInv?.buyerPartyId ?? (typeof payload.partyId === "string" ? payload.partyId : null);
  const currentParty = partyIdForLookup
    ? workspace.store.getParty(businessId, partyIdForLookup)
    : undefined;
  const recipientPhone = currentParty?.phone?.trim() ?? "";
  const invoiceNumber = currentInv?.number ?? String(payload.invoiceNumber ?? outbox.aggregateId);
  const balancePaiseStr = currentBalancePaise.toString();
  const partyName =
    currentParty?.name ?? (typeof payload.partyName === "string" ? payload.partyName : "Customer");
  const dueDate = currentInv?.dueDate ? String(currentInv.dueDate) : null;

  const skipReason = isCancelled
    ? "INVOICE_CANCELLED"
    : currentInv.status !== "POSTED"
      ? "INVOICE_NOT_POSTED"
      : isSettled
        ? "INVOICE_SETTLED"
        : !recipientPhone
          ? "RECIPIENT_MISSING"
          : null;

  const dispatchMetadata: ReminderDispatchMetadata = {
    invoiceId: currentInv?.id ?? outbox.aggregateId,
    invoiceNumber,
    partyId: currentInv?.buyerPartyId ?? partyIdForLookup,
    partyName,
    recipientPhone,
    balancePaise: balancePaiseStr,
    dueDate,
  };

  const receiptArgs = receiptArgsFromMetadata(dispatchMetadata, { jobId, channel, providerKind });

  // Phase 4: Durable attempt ledger — one atomic transaction, committed BEFORE
  // any external request. Concurrent executions are serialized by the ledger:
  // exactly one attempt may ever proceed to the provider for a job.
  type LedgerOutcome =
    | {
        type: "ACCEPTED_EXISTING";
        providerRef: string | null;
        metadata: ReminderDispatchMetadata;
      }
    | {
        type: "SKIPPED_EXISTING";
        reason: string;
        metadata: ReminderDispatchMetadata;
      }
    | { type: "SKIPPED" }
    | { type: "PROCEED"; attemptToken: string };

  const attemptToken = randomUUID();
  const ledgerOutcome = await pg().withBusiness(businessId, async (client) => {
    const existing = await client.query(
      `SELECT status, provider_ref, error_code, request_payload FROM finos.reminder_dispatches
       WHERE business_id = $1 AND job_id = $2 FOR UPDATE`,
      [businessId, jobId],
    );

    const row = existing.rows[0] as
      | {
          status: string;
          provider_ref: string | null;
          error_code: string | null;
          request_payload: unknown;
        }
      | undefined;

    if (row?.status === "ACCEPTED") {
      // Already accepted by the provider: never resend. Rehydrate the receipt
      // from the canonical dispatch metadata, not later workspace values.
      return {
        type: "ACCEPTED_EXISTING",
        providerRef: row.provider_ref,
        metadata: historicalDispatchMetadata(
          parseStoredDispatchMetadata(row.request_payload),
          payload,
          outbox.aggregateId,
        ),
      } as LedgerOutcome;
    }

    if (row?.status === "SKIPPED") {
      // SKIPPED is terminal: replay the original skip reason even if the
      // invoice was reopened or the recipient changed afterwards.
      const storedMetadata = parseStoredDispatchMetadata(row.request_payload);
      return {
        type: "SKIPPED_EXISTING",
        reason: row.error_code ?? storedMetadata?.skipReason ?? "UNKNOWN_SKIP_REASON",
        metadata: historicalDispatchMetadata(storedMetadata, payload, outbox.aggregateId),
      } as LedgerOutcome;
    }

    if (row?.status === "SENDING" || row?.status === "UNKNOWN") {
      // An attempt is in flight or its outcome is unknown (timeout/crash/5xx).
      // Automatic resend is blocked to prevent double-messaging.
      throw new ReminderRecoveryNeededError(
        `Prior dispatch attempt for job ${jobId} is in ${row.status} state. Automatic resend is blocked to prevent double-messaging. Operator recovery required.`,
      );
    }

    if (skipReason) {
      // Settled/cancelled/recipient missing: record SKIPPED (never a message).
      // Rejected attempts may be superseded by a skip; nothing else can be.
      const skippedMetadata: ReminderDispatchMetadata = { ...dispatchMetadata, skipReason };
      const skipped = await client.query(
        `INSERT INTO finos.reminder_dispatches (
           business_id, job_id, channel, provider, recipient_phone, attempt_token,
           status, error_code, error_message, request_payload, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'SKIPPED', $7, $8, $9, now(), now())
         ON CONFLICT (business_id, job_id) DO UPDATE
         SET status = 'SKIPPED', error_code = $7, error_message = $8,
             request_payload = $9, updated_at = now()
         WHERE finos.reminder_dispatches.status = 'REJECTED'`,
        [
          businessId,
          jobId,
          channel,
          providerKind,
          recipientPhone || "unknown",
          attemptToken,
          skipReason,
          `Delivery skipped because invoice is ${skipReason.toLowerCase().replace("_", " ")}`,
          JSON.stringify(skippedMetadata),
        ],
      );
      if (!skipped.rowCount) throw new ReminderRecoveryNeededError("Another execution owns this reminder dispatch.");
      return { type: "SKIPPED" } as LedgerOutcome;
    }

    // Resolve configuration before recording SENDING. Missing configuration
    // rolls back this transaction without creating an unknown dispatch attempt.
    if (channel === "WHATSAPP") whatsappConfig = getWhatsAppConfig(env);
    else msg91Config = getMsg91Config(env);

    let proceed: LedgerOutcome;
    if (row?.status === "REJECTED") {
      // Definite provider rejection is retryable: CAS to SENDING with a fresh
      // attempt token and the canonical values for THIS attempt. Zero rows
      // means another execution won the transition.
      const updateRes = await client.query(
        `UPDATE finos.reminder_dispatches
         SET status = 'SENDING',
             attempt_token = $3,
             error_code = NULL,
             error_message = NULL,
             request_payload = $4,
             updated_at = now()
         WHERE business_id = $1 AND job_id = $2 AND status = 'REJECTED'`,
        [businessId, jobId, attemptToken, JSON.stringify(dispatchMetadata)],
      );
      if ((updateRes.rowCount ?? 0) === 0) {
        throw new JobConflictError(`Concurrent state modification on dispatch for job ${jobId}`);
      }
      proceed = { type: "PROCEED", attemptToken };
    } else {
      // No ledger row yet: record the attempt durably, committed before the
      // provider request. ON CONFLICT DO NOTHING keeps concurrent executions
      // from both proceeding.
      const inserted = await client.query(
        `INSERT INTO finos.reminder_dispatches (
           business_id, job_id, channel, provider, recipient_phone, attempt_token,
           status, request_payload, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'SENDING', $7, now(), now())
         ON CONFLICT (business_id, job_id) DO NOTHING`,
        [
          businessId,
          jobId,
          channel,
          providerKind,
          recipientPhone,
          attemptToken,
          JSON.stringify(dispatchMetadata),
        ],
      );
      if (!inserted.rowCount) throw new ReminderRecoveryNeededError("Another execution owns this reminder dispatch.");
      proceed = { type: "PROCEED", attemptToken };
    }

    // The initial claim check ran before this transaction. Re-check it after
    // every lock/insert wait and before the external request so an old token
    // that lost its lease while waiting can never proceed to the provider.
    const fence = await client.query(
      `SELECT 1 FROM finos.outbox_delivery
       WHERE business_id = $1 AND id = $2
         AND status = 'RUNNING'
         AND claim_token = $3
         AND lease_until > clock_timestamp()`,
      [businessId, jobId, claimToken],
    );
    if (fence.rows.length === 0) {
      throw new JobFencedOutError(`Claim token/lease for job ${jobId} is no longer current`);
    }
    return proceed;
  });

  const persistReceipt = async (data: Record<string, unknown>) => {
    const receiptBuffer = Buffer.from(JSON.stringify(data, null, 2), "utf8");
    // Acceptance is durable in the ledger. A stale executor must still report
    // lease loss; a subsequent valid claim rebuilds this receipt without sending.
    return pg().withBusiness(businessId, (client) =>
      persistJobArtifact(client, {
        businessId,
        jobId,
        claimToken,
        contentType: "application/json",
        byteSize: receiptBuffer.byteLength,
        data: receiptBuffer,
        filename: `reminder-${jobId}.json`,
      }),
    );
  };

  if (ledgerOutcome.type === "ACCEPTED_EXISTING") {
    const storedArgs = receiptArgsFromMetadata(ledgerOutcome.metadata, {
      jobId,
      channel,
      providerKind,
    });
    const result = await persistReceipt(
      acceptedReceiptData({
        ...storedArgs,
        providerRef: ledgerOutcome.providerRef ?? "accepted",
      }),
    );
    return {
      jobId,
      status: "completed",
      byteSize: result.byteSize,
      filename: result.filename,
      reused: result.reused,
      accepted: true,
      providerRef: ledgerOutcome.providerRef,
    };
  }

  if (ledgerOutcome.type === "SKIPPED_EXISTING") {
    const storedArgs = receiptArgsFromMetadata(ledgerOutcome.metadata, {
      jobId,
      channel,
      providerKind,
    });
    const result = await persistReceipt(
      skipReceiptData({ ...storedArgs, reason: ledgerOutcome.reason }),
    );
    return {
      jobId,
      status: "completed",
      byteSize: result.byteSize,
      filename: result.filename,
      reused: result.reused,
      skipped: true,
    };
  }

  if (ledgerOutcome.type === "SKIPPED") {
    const result = await persistReceipt(skipReceiptData({ ...receiptArgs, reason: skipReason! }));
    return {
      jobId,
      status: "completed",
      byteSize: result.byteSize,
      filename: result.filename,
      reused: result.reused,
      skipped: true,
    };
  }

  // Phase 5: External provider request — exactly one attempt owns the dispatch.
  // Server values only: no client message text or recipient is ever used.
  // Balance formatting stays in BigInt paise (no Number conversion), and the
  // values are the same ones durably recorded in request_payload above.
  const reminderData: ReminderPayloadData = {
    invoiceNumber: dispatchMetadata.invoiceNumber,
    partyName: dispatchMetadata.partyName,
    balanceFormatted: `₹${formatPaiseExact(currentBalancePaise)}`,
    dueDate: dispatchMetadata.dueDate,
    recipientPhone: dispatchMetadata.recipientPhone,
  };

  const fetchFn = options?.fetchFn ?? fetch;
  const dispatchResult =
    channel === "WHATSAPP"
      ? await dispatchWhatsAppReminder(whatsappConfig!, reminderData, fetchFn)
      : await dispatchMsg91Reminder(msg91Config!, reminderData, fetchFn);

  // Phase 6: Complete the attempt record with CAS on attempt_token. The
  // original attempt owner may finish its row even if the job lease expired;
  // a different attempt token can never overwrite it.
  const completeAttempt = async (sql: string, params: unknown[]): Promise<void> => {
    const res = await pg().withBusiness(businessId, (client) => client.query(sql, params));
    if ((res.rowCount ?? 0) === 0) {
      throw new ReminderRecoveryNeededError(
        `Attempt token no longer owns dispatch row for job ${jobId}; outcome retained for operator recovery.`,
      );
    }
  };

  if (dispatchResult.outcome === "ACCEPTED") {
    await completeAttempt(
      `UPDATE finos.reminder_dispatches
       SET status = 'ACCEPTED',
           provider_ref = $4,
           response_payload = $5,
           updated_at = now()
       WHERE business_id = $1 AND job_id = $2 AND attempt_token = $3`,
      [businessId, jobId, ledgerOutcome.attemptToken, dispatchResult.providerRef, JSON.stringify(dispatchResult.responsePayload)],
    );

    const result = await persistReceipt(
      acceptedReceiptData({ ...receiptArgs, providerRef: dispatchResult.providerRef }),
    );

    return {
      jobId,
      status: "completed",
      byteSize: result.byteSize,
      filename: result.filename,
      reused: result.reused,
      accepted: true,
      providerRef: dispatchResult.providerRef,
    };
  }

  if (dispatchResult.outcome === "REJECTED") {
    // Definite rejection: record it and surface a typed retryable error.
    await completeAttempt(
      `UPDATE finos.reminder_dispatches
       SET status = 'REJECTED',
           error_code = $4,
           error_message = $5,
           response_payload = $6,
           updated_at = now()
       WHERE business_id = $1 AND job_id = $2 AND attempt_token = $3`,
      [
        businessId,
        jobId,
        ledgerOutcome.attemptToken,
        dispatchResult.errorCode,
        dispatchResult.errorMessage,
        JSON.stringify(dispatchResult.responsePayload ?? {}),
      ],
    );

    throw new ReminderRejectionError(dispatchResult.errorCode, dispatchResult.errorMessage);
  }

  // UNKNOWN outcome (timeout, network error, 5xx, malformed 2xx): the provider
  // may or may not have sent the message. Record UNKNOWN; never resend
  // automatically.
  await completeAttempt(
    `UPDATE finos.reminder_dispatches
     SET status = 'UNKNOWN',
         error_code = $4,
         error_message = $5,
         response_payload = $6,
         updated_at = now()
     WHERE business_id = $1 AND job_id = $2 AND attempt_token = $3`,
    [
      businessId,
      jobId,
      ledgerOutcome.attemptToken,
      dispatchResult.errorCode,
      dispatchResult.errorMessage,
      JSON.stringify(dispatchResult.responsePayload ?? {}),
    ],
  );

  throw new ReminderAmbiguousOutcomeError(
    `Ambiguous provider outcome (${dispatchResult.errorCode}): ${dispatchResult.errorMessage}. Cannot resend automatically. Operator recovery required.`,
    dispatchResult.errorCode,
  );
}
