import { randomUUID } from "node:crypto";
import {
  accountingPeriodOf,
  type GstSnapshot,
  type GstSnapshotKind,
  type OutboxMessage,
} from "@finos/domain";
import { pg } from "./pg";
import { runCommand } from "./workspace";
import {
  isValidUuid,
  jobEventType,
  persistJobArtifact,
  verifyJobClaim,
  type ExecuteJobResult,
  type GstSnapshotQueueJobResult,
} from "./backgroundJobs";
import {
  InputError,
  businessDate,
  idempotencyReplay,
  jsonSafe,
  requestHash,
} from "./commands";

/** Operation namespace for the durable snapshot's execution idempotency record. */
export const GST_SNAPSHOT_EXECUTION_OPERATION = "job.gst.snapshot";

/**
 * A GST snapshot may only cover one calendar month, with from <= to. The
 * domain service enforces the same rule at execution time; validating here
 * rejects an impossible job before an outbox row or idempotency record exists.
 */
export function validateGstSnapshotPeriod(from: string, to: string): void {
  businessDate(from, "from");
  businessDate(to, "to");
  if (from > to) {
    throw new InputError("from must not be after to");
  }
  if (accountingPeriodOf(from) !== accountingPeriodOf(to)) {
    throw new InputError("from and to must be in the same calendar month");
  }
}

function requireGstSnapshotKind(value: unknown): GstSnapshotKind {
  if (value !== "GSTR1" && value !== "GSTR3B") {
    throw new InputError("snapshotKind must be GSTR1 or GSTR3B");
  }
  return value;
}

/**
 * Queue a GST preparation snapshot job.
 *
 * The outbox payload carries only the requested kind, period and the actor
 * copied from the authenticated queue request. No client totals, documents or
 * review flag are accepted: the snapshot is always computed from the
 * authoritative workspace at execution time and is always PREPARED.
 */
export async function queueGstSnapshotJob(options: {
  businessId: string;
  snapshotKind: GstSnapshotKind;
  from: string;
  to: string;
  idempotencyKey: string;
  expectedVersion: bigint;
  actorId?: string;
  body: Record<string, unknown>;
}): Promise<{ data: GstSnapshotQueueJobResult; version: string; replayed: boolean }> {
  const { businessId, from, to, idempotencyKey, expectedVersion, actorId, body } = options;
  const snapshotKind = requireGstSnapshotKind(options.snapshotKind);
  validateGstSnapshotPeriod(from, to);

  const outcome = await runCommand(
    businessId,
    expectedVersion,
    (workspace) => {
      const execute = (): GstSnapshotQueueJobResult => {
        const jobId = randomUUID();
        const now = new Date().toISOString();
        const message: OutboxMessage = {
          id: jobId,
          businessId,
          aggregateType: "gst_snapshot",
          // The durable snapshot id does not exist yet; this identifies the
          // requested preparation period without pretending an invoice exists.
          aggregateId: `${snapshotKind}:${from}:${to}`,
          eventType: jobEventType("GST_SNAPSHOT"),
          payload: {
            snapshotKind,
            from,
            to,
            actorId: actorId ?? null,
            queuedAt: now,
          },
          createdAt: now,
        };

        workspace.store.appendOutbox(message);

        return {
          jobId,
          kind: "GST_SNAPSHOT",
          status: "queued",
          snapshotKind,
          from,
          to,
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

interface QueuedGstSnapshot {
  snapshotKind: GstSnapshotKind;
  from: string;
  to: string;
  actorId?: string;
}

/** Read and re-validate the server-side outbox payload for one GST job. */
function parseQueuedGstSnapshot(payload: unknown): QueuedGstSnapshot {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new InputError("GST snapshot outbox payload is invalid");
  }
  const record = payload as Record<string, unknown>;
  const snapshotKind = requireGstSnapshotKind(record.snapshotKind);
  if (typeof record.from !== "string" || typeof record.to !== "string") {
    throw new InputError("GST snapshot outbox payload is missing from/to");
  }
  validateGstSnapshotPeriod(record.from, record.to);
  return {
    snapshotKind,
    from: record.from,
    to: record.to,
    actorId: typeof record.actorId === "string" ? record.actorId : undefined,
  };
}

/**
 * Artifact JSON for a snapshot. jsonSafe preserves every value exactly:
 * Money/Decimal serialise to decimal strings and bigint to strings, so no
 * paise amount is ever coerced through Number. The metadata is deliberately
 * honest about preparation only — this job never reviews or files a return.
 */
export function buildGstSnapshotArtifact(snapshot: GstSnapshot): Record<string, unknown> {
  return {
    ...(jsonSafe(snapshot) as unknown as Record<string, unknown>),
    snapshotId: snapshot.id,
    preparation: {
      status: snapshot.status,
      prepared: true,
      reviewed: false,
      filed: false,
      note: "GST preparation workpaper only. Not reviewed or filed; no GST portal submission was performed.",
    },
  };
}

/**
 * Execute a GST snapshot job:
 * 1. Verify the current claim token/lease and event type before computing
 *    anything (no snapshot is created for a stale claim).
 * 2. Compute the snapshot from the authoritative workspace at execution time,
 *    inside runCommand so the snapshot insert and its `job.gst.snapshot`
 *    idempotency record commit in one transaction. On a retry the idempotency
 *    service replays the original snapshot and never creates a second one.
 * 3. Build the JSON artifact without holding locks and persist it with a
 *    second fencing check.
 *
 * A snapshot can commit before the artifact if the lease changes between the
 * two steps. That is recoverable: the next claim for the same job replays the
 * idempotency record and writes the missing artifact. A database lease is not
 * proof of exactly-once external effects; this job has no external provider
 * call, and the snapshot row itself is the durable idempotent effect.
 */
export async function executeGstSnapshotJob(
  businessId: string,
  jobId: string,
  claimToken: string,
): Promise<ExecuteJobResult> {
  if (!isValidUuid(claimToken)) {
    throw new InputError("claimToken must be a valid UUID");
  }

  // Phase 1: verify fencing and claim state independently in the DB.
  const check = await pg().withBusiness(businessId, (client) =>
    verifyJobClaim(client, businessId, jobId, claimToken, jobEventType("GST_SNAPSHOT")),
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

  const queued = parseQueuedGstSnapshot(check.outbox!.payload);
  const canonicalRequest = {
    businessId,
    jobId,
    kind: "GST_SNAPSHOT" as const,
    snapshotKind: queued.snapshotKind,
    from: queued.from,
    to: queued.to,
  };

  // Phase 2: compute from the current workspace. The idempotency record is
  // written in the same runCommand transaction as the snapshot insert. A
  // replay must not call createSnapshot again, or it would append a second
  // snapshot change before the idempotency service could return.
  const outcome = await runCommand(
    businessId,
    null,
    (workspace) =>
      workspace.services.idempotency.run(
        businessId,
        GST_SNAPSHOT_EXECUTION_OPERATION,
        jobId,
        requestHash(canonicalRequest),
        () => ({
          snapshot: workspace.services.gst.createSnapshot({
            businessId,
            kind: queued.snapshotKind,
            from: queued.from,
            to: queued.to,
            generatedBy: queued.actorId,
            // Never let a queued payload or client request review/filing status:
            // manual review remains a separate existing workflow.
            review: false,
          }),
        }),
      ),
    idempotencyReplay(GST_SNAPSHOT_EXECUTION_OPERATION, jobId, canonicalRequest),
  );

  const snapshot = outcome.result.result.snapshot;
  const artifactBuffer = Buffer.from(
    JSON.stringify(buildGstSnapshotArtifact(snapshot), null, 2),
    "utf8",
  );
  const filename = `gst-${snapshot.kind}-${snapshot.periodKey}-${snapshot.id}.json`;

  // Phase 3: persist with a current claim check. If this attempt was fenced
  // out, the snapshot remains committed and a later claim reuses it.
  const persisted = await pg().withBusiness(businessId, (client) =>
    persistJobArtifact(client, {
      businessId,
      jobId,
      claimToken,
      contentType: "application/json",
      byteSize: artifactBuffer.byteLength,
      data: artifactBuffer,
      filename,
    }),
  );

  return {
    jobId,
    status: "completed",
    byteSize: persisted.reused ? persisted.byteSize : artifactBuffer.byteLength,
    filename: persisted.reused ? persisted.filename : filename,
    reused: persisted.reused,
    ...(persisted.reused ? {} : { snapshotId: snapshot.id }),
  };
}
