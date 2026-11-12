import { NextResponse } from "next/server";
import { apiOptions, handleApiError, requireApiOrSession, setCors } from "../_lib";
import {
  InputError,
  idempotencyKey,
  jsonBody,
  requiredBusinessDate,
  requiredEnum,
  requiredExpectedVersion,
  requiredString,
} from "@/lib/server/commands";
import { AuthError, authenticateApiKey, type Permission } from "@/lib/server/auth";
import {
  JOB_KINDS,
  isJobKind,
  jobProducerPermission,
  queueInvoicePdfJob,
  type QueueJobResult,
} from "@/lib/server/backgroundJobs";
import { queueReminderJob } from "@/lib/server/reminderJob";
import { queueGstSnapshotJob, validateGstSnapshotPeriod } from "@/lib/server/gstJob";

/**
 * Enforce the per-kind permission when authentication could not check it
 * inline (API keys are checked inside authenticateApiKey; session permissions
 * are on the returned view).
 */
async function ensurePermission(
  auth: { userId: string; role: string; view: { permissions: Permission[] } } | undefined,
  request: Request,
  permission: Permission,
): Promise<void> {
  if (auth) {
    if (!auth.view.permissions.includes(permission)) {
      throw new AuthError(403, "FORBIDDEN", `Your ${auth.role.toLowerCase()} role cannot perform this action.`);
    }
    return;
  }
  // API key path: requireApiOrSession already validated the key identity;
  // re-run the check with the specific permission.
  await authenticateApiKey(request, permission);
}

export function OPTIONS(): Response {
  return apiOptions();
}

export async function POST(request: Request): Promise<Response> {
  try {
    // Authentication always happens before any body metadata is read.
    const { businessId, auth } = await requireApiOrSession(request);
    const body = await jsonBody(request);

    const kind = requiredString(body, "kind");
    if (!isJobKind(kind)) {
      throw new InputError(`kind must be one of ${JOB_KINDS.join(", ")}`);
    }
    await ensurePermission(auth, request, jobProducerPermission(kind));

    const key = idempotencyKey(request);
    if (!key) {
      throw new InputError("Idempotency-Key header is required");
    }

    const version = requiredExpectedVersion(request, body);

    let outcome: { data: QueueJobResult; version: string; replayed: boolean };
    if (kind === "GST_SNAPSHOT") {
      // GST jobs are period-scoped and deliberately do not require an
      // invoiceId. Only the requested kind/period is taken from the client.
      const from = requiredBusinessDate(body, "from");
      const to = requiredBusinessDate(body, "to");
      validateGstSnapshotPeriod(from, to);
      outcome = await queueGstSnapshotJob({
        businessId,
        snapshotKind: requiredEnum(body, "snapshotKind", ["GSTR1", "GSTR3B"] as const),
        from,
        to,
        idempotencyKey: key,
        expectedVersion: version,
        actorId: auth?.userId,
        body,
      });
    } else {
      const invoiceId = requiredString(body, "invoiceId");
      outcome =
        kind === "REMINDER"
          ? await queueReminderJob({
              businessId,
              invoiceId,
              // Only the channel is taken from the client; invoice, party, phone
              // and balance are sourced from the server's canonical workspace.
              channel: requiredEnum(body, "channel", ["WHATSAPP", "SMS"] as const),
              idempotencyKey: key,
              expectedVersion: version,
              actorId: auth?.userId,
              body,
            })
          : await queueInvoicePdfJob({
              businessId,
              invoiceId,
              idempotencyKey: key,
              expectedVersion: version,
              actorId: auth?.userId,
              body,
            });
    }

    return setCors(
      NextResponse.json(
        {
          data: outcome.data,
          meta: {
            version: outcome.version,
            replayed: outcome.replayed,
          },
        },
        { status: 202 },
      ),
    );
  } catch (error) {
    return setCors(handleApiError(error));
  }
}
