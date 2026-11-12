import { NextResponse } from "next/server";
import { apiError, apiOptions, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { AuthError, authenticateApiKey, type Permission } from "@/lib/server/auth";
import { getJobArtifact, getJobStatus, jobReadPermission } from "@/lib/server/backgroundJobs";

/**
 * Enforce the per-kind permission once the job kind is known from the DB:
 * sessions check the view; API keys re-run the key permission check. No
 * artifact bytes are served before authentication and authorization complete.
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

    // Resolve the job kind first so a kind-specific permission is enforced
    // before any artifact data leaves the server (no cross-kind data exposure).
    const job = await getJobStatus(businessId, id);
    if (!job) {
      return setCors(apiError(404, "NOT_FOUND", `Job ${id} not found`));
    }
    await ensurePermission(auth, request, jobReadPermission(job.kind));

    const artifact = await getJobArtifact(businessId, id);
    if (!artifact) {
      return setCors(apiError(404, "NOT_FOUND", `Artifact for job ${id} not found`));
    }

    const sanitizedFilename = artifact.filename.replace(/[^a-zA-Z0-9._-]/g, "_");

    const response = new NextResponse(new Uint8Array(artifact.data), {
      status: 200,
      headers: {
        "Content-Type": artifact.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${sanitizedFilename}"`,
        "Cache-Control": "private, no-store, max-age=0, must-revalidate",
      },
    });

    return setCors(response);
  } catch (error) {
    return setCors(handleApiError(error));
  }
}
