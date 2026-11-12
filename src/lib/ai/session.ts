import { readApiResponse } from "@/lib/client/apiResponse";

export interface AssistantSession { permissions: string[]; role?: string }

/** Existing session boundary only. No browser-storage permissions or credentials. */
export async function readAssistantSession(businessId: string, signal: AbortSignal): Promise<AssistantSession> {
  const response = await fetch("/api/auth/session", {
    method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "x-business-id": businessId },
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  const { data } = await readApiResponse<{ business?: { id?: string }; permissions?: unknown; role?: string }>(response);
  if (data?.business?.id !== businessId || !Array.isArray(data.permissions) || !data.permissions.every(p => typeof p === "string")) {
    throw new Error("Permissions could not be verified for this business.");
  }
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  return { permissions: data.permissions, role: data.role };
}
