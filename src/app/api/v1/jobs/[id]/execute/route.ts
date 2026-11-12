import { apiError, apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { InputError, jsonBody, requiredString } from "@/lib/server/commands";
import {
  executeInvoicePdfJob,
  getJobStatus,
  isValidUuid,
  JobConflictError,
  JobArtifactTooLargeError,
  JobFencedOutError,
  JobNotFoundError,
} from "@/lib/server/backgroundJobs";
import {
  executeReminderJob,
  ReminderAmbiguousOutcomeError,
  ReminderConfigError,
  ReminderRejectionError,
  ReminderRecoveryNeededError,
} from "@/lib/server/reminderJob";
import { executeGstSnapshotJob } from "@/lib/server/gstJob";

export function OPTIONS(): Response {
  return apiOptions();
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { businessId } = await requireApiOrSession(request, "jobs.process");
    const { id } = await params;
    const body = await jsonBody(request);

    const claimToken = requiredString(body, "claimToken");
    if (!isValidUuid(claimToken)) {
      throw new InputError("claimToken must be a valid UUID");
    }

    // Dispatch on the event type stored in the DB outbox — the request body
    // carries only the worker's claim token; message content and recipients
    // always come from the server-side outbox payload.
    const job = await getJobStatus(businessId, id);
    if (!job) {
      return setCors(apiError(404, "NOT_FOUND", `Job ${id} not found`));
    }

    const outcome =
      job.kind === "REMINDER"
        ? await executeReminderJob(businessId, id, claimToken)
        : job.kind === "GST_SNAPSHOT"
          ? await executeGstSnapshotJob(businessId, id, claimToken)
          : await executeInvoicePdfJob(businessId, id, claimToken);

    return setCors(apiOk(outcome));
  } catch (error) {
    if (error instanceof JobArtifactTooLargeError) return setCors(apiError(413, "ARTIFACT_TOO_LARGE", error.message));
    if (error instanceof JobNotFoundError) {
      return setCors(apiError(404, "NOT_FOUND", error.message));
    }
    // ReminderRecoveryNeededError extends JobConflictError — check it first.
    if (error instanceof ReminderRecoveryNeededError) {
      return setCors(apiError(409, "RECOVERY_NEEDED", error.message));
    }
    if (error instanceof ReminderAmbiguousOutcomeError) {
      return setCors(apiError(409, "PROVIDER_UNKNOWN", error.message, { providerCode: error.code }));
    }
    if (error instanceof ReminderConfigError) {
      return setCors(apiError(503, "PROVIDER_NOT_CONFIGURED", error.message));
    }
    if (error instanceof ReminderRejectionError) {
      return setCors(apiError(422, "PROVIDER_REJECTED", error.message, { providerCode: error.code }));
    }
    if (error instanceof JobFencedOutError) {
      return setCors(apiError(409, "FENCED_OUT", error.message));
    }
    if (error instanceof JobConflictError) {
      return setCors(apiError(409, "CONFLICT", error.message));
    }
    return setCors(handleApiError(error));
  }
}
