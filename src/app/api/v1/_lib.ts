import { NextResponse } from "next/server";
import { AuthError, authenticateApiKey, authenticateRequest, loadBusinessView, type BusinessView, type Permission, type RequestAuth } from "@/lib/server/auth";
import { InputError, MissingWorkspaceVersionError } from "@/lib/server/commands";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { VersionConflictError } from "@finos/database";
import { DomainError } from "@finos/domain";
import { PayloadTooLargeError } from "@/lib/server/requestBody";

export function apiError(status: number, code: string, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status, headers: { "Cache-Control": "private, no-store" } });
}
export function apiOk(data: unknown, meta?: Record<string, unknown>) { return NextResponse.json({ data, ...(meta ? { meta } : {}) }, { headers: { "Cache-Control": "private, no-store" } }); }
export function apiOptions(): Response { return setCors(new Response(null, { status: 204 })); }
export async function requireAuth(request: Request, permission?: Permission, options?: { mutation?: boolean }): Promise<RequestAuth> { return authenticateRequest(request, permission, options); }
export async function requireApiOrSession(request: Request, permission?: Permission, options?: { mutation?: boolean }): Promise<{ businessId: string; business: BusinessView; auth?: RequestAuth }> {
  try { const auth = await authenticateRequest(request, permission, options); return { businessId: auth.businessId, business: auth.view.business, auth }; }
  catch (error) {
    const authorization = request.headers.get("authorization") ?? "";
    const hasApiKey = request.headers.has("x-api-key") || /^Bearer\s+\S+/i.test(authorization);
    if (error instanceof AuthError && error.status === 401 && hasApiKey) {
      const key = await authenticateApiKey(request, permission);
      return { businessId: key.businessId, business: await loadBusinessView(key.businessId) };
    }
    throw error;
  }
}
export async function withAuth(request: Request, handler: (snapshot: ReturnType<typeof buildUiSnapshot>) => Promise<Response> | Response, permission?: Permission): Promise<Response> {
  try {
    const { businessId, business } = await requireApiOrSession(request, permission);
    return await handler(buildUiSnapshot(await loadWorkspace(businessId), business));
  } catch (error) { return handleApiError(error); }
}
export function setCors<T extends Response>(response: T): T {
  // The pilot browser uses same-origin APIs; server integrations do not need CORS.
  response.headers.delete("Access-Control-Allow-Origin");
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, x-api-key, x-csrf-token, x-business-id, idempotency-key, x-workspace-version");
  return response;
}
export function handleApiError(error: unknown): Response {
  if (error instanceof PayloadTooLargeError) return apiError(413, "PAYLOAD_TOO_LARGE", error.message);
  if (error instanceof AuthError) return apiError(error.status, error.code, error.message, error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : undefined);
  if (error instanceof MissingWorkspaceVersionError) return apiError(428, "PRECONDITION_REQUIRED", error.message);
  if (error instanceof VersionConflictError) return apiError(409, "VERSION_CONFLICT", "Workspace changed; refresh and retry.", { currentVersion: error.currentVersion.toString() });
  if (error instanceof DomainError) return apiError(error.status, error.code, error.message, error.fields ? { fields: error.fields } : undefined);
  if (error instanceof InputError) return apiError(400, "BAD_REQUEST", error.message);
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string" && /^[A-Z0-9]{5}$/.test(error.code)) {
    console.error(JSON.stringify({ event: "api_database_error", code: error.code, time: new Date().toISOString() }));
    return apiError(500, "DATABASE_ERROR", "Database operation failed.");
  }
  console.error(JSON.stringify({ event: "api_internal_error", time: new Date().toISOString() }));
  return apiError(500, "INTERNAL_ERROR", "The request could not be completed. Try again or contact your administrator.");
}
