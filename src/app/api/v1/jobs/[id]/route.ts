import { apiError, apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { AuthError, authenticateApiKey, type Permission } from "@/lib/server/auth";
import { getJobStatus, jobReadPermission } from "@/lib/server/backgroundJobs";

/**
 * Enforce the per-kind permission once the job kind is known from the DB:
 * sessions check the view; API keys re-run the key permission check. No job
 * metadata is returned before authentication and authorization complete.
 */
async function ensurePermission(
  auth: { role: string; view: { permissions: Permission[] } } | undefined,
  request: Request,
  permission: Permission,
): Promise<void> {
  if (auth) {
    if (!auth.view.permissions.includes(permission)) {
      throw new AuthError(403, "FORBIDDEN", `Your ${auth.role.toLowerCase()} role cannot perform this action.`);
    }
    return;
  }
  await authenticateApiKey(request, permission);
}

export function OPTIONS(): Response {
  return apiOptions();
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { businessId, auth } = await requireApiOrSession(request, undefined, { mutation: false });
    const { id } = await params;

    const job = await getJobStatus(businessId, id);
    if (!job) {
      return setCors(apiError(404, "NOT_FOUND", `Job ${id} not found`));
    }

    await ensurePermission(auth, request, jobReadPermission(job.kind));

    return setCors(apiOk(job));
  } catch (error) {
    return setCors(handleApiError(error));
  }
}
