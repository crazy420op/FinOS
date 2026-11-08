import { NextResponse } from "next/server";
import { AuthError, authenticateApiKey, authenticateRequest, loadBusinessView, type BusinessView, type Permission, type RequestAuth } from "@/lib/server/auth";
import { MissingWorkspaceVersionError } from "@/lib/server/commands";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { VersionConflictError } from "@finos/database";
import { DomainError } from "@finos/domain";

export function apiError(status: number, code: string, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status });
}
export function apiOk(data: unknown, meta?: Record<string, unknown>) { return NextResponse.json({ data, ...(meta ? { meta } : {}) }); }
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
  response.headers.set("Access-Control-Allow-Origin", "*");
  response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, x-api-key, x-csrf-token, x-business-id, idempotency-key");
  return response;
}
export function handleApiError(error: unknown): Response {
  if (error instanceof AuthError) return apiError(error.status, error.code, error.message, error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : undefined);
  if (error instanceof MissingWorkspaceVersionError) return apiError(428, "PRECONDITION_REQUIRED", error.message);
  if (error instanceof VersionConflictError) return apiError(409, "VERSION_CONFLICT", "Workspace changed; refresh and retry.", { currentVersion: error.currentVersion.toString() });
  if (error instanceof DomainError) return apiError(error.status, error.code, error.message, error.fields ? { fields: error.fields } : undefined);
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string" && /^[A-Z0-9]{5}$/.test(error.code)) return apiError(500, "DATABASE_ERROR", "Database operation failed.");
  return apiError(400, "BAD_REQUEST", error instanceof Error ? error.message : "Unknown error");
}
