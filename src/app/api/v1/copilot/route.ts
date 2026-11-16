import { NextResponse } from "next/server";
import { apiError, handleApiError, requireAuth } from "../_lib";
import { buildRedactedContext, providerConfigFromEnv, resolveWithProvider } from "@/lib/server/copilot";
import { readLimitedText } from "@/lib/server/requestBody";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const raw = await readLimitedText(request, 12_000);

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return apiError(400, "BAD_REQUEST", "Request body must be valid JSON.");
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.input !== "string") return apiError(400, "BAD_REQUEST", "Input is required.");

    // Remote routing is a separate capability from the local assistant. It is
    // off unless the operator explicitly enables it and the caller is an owner.
    // The local assistant never calls this route.
    if (process.env.FINOS_COPILOT_PROVIDER_ENABLED !== "true") return apiError(501, "PROVIDER_NOT_CONFIGURED", "Remote AI routing is not enabled for this deployment.");
    if (auth.role !== "OWNER") return apiError(403, "FORBIDDEN", "Remote AI routing requires the owner role.");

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
