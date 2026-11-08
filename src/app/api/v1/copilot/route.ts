import { NextResponse } from "next/server";
import { apiError, handleApiError, requireAuth } from "../_lib";
import { buildRedactedContext, providerConfigFromEnv, resolveWithProvider } from "@/lib/server/copilot";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const raw = await request.text();
    if (raw.length > 12_000) return apiError(413, "PAYLOAD_TOO_LARGE", "Copilot request is too large.");

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return apiError(400, "BAD_REQUEST", "Request body must be valid JSON.");
    }
    if (typeof body.input !== "string") return apiError(400, "BAD_REQUEST", "Input is required.");

    const context = buildRedactedContext({
      ...(body.context && typeof body.context === "object" ? body.context : {}),
      permissions: auth.view.permissions,
      role: auth.view.role,
    });
    const decision = await resolveWithProvider(body.input, context, providerConfigFromEnv());
    return NextResponse.json({ data: decision });
  } catch (error) {
    return handleApiError(error);
  }
}
