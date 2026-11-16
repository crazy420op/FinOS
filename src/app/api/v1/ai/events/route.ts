import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import {
  MAX_TELEMETRY_BODY_BYTES,
  validateTelemetryPayload,
} from "@/lib/ai/telemetrySchema";
import {
  getGlobalAiTelemetryCounters,
  getTenantAiTelemetryCounters,
  recordAiTelemetry,
} from "@/lib/server/ai/telemetry";

export const runtime = "nodejs";

function isKillSwitchActive(): boolean {
  return (
    process.env.FINOS_AI_KILL_SWITCH === "true" ||
    process.env.AI_KILL_SWITCH === "true"
  );
}

export async function POST(request: Request) {
  try {
    // 1. Auth check with mutation: true (enforces CSRF for session auth)
    const auth = await requireAuth(request, "reports.view", { mutation: true });

    // 2. Deny SUPPORT role explicitly
    if (auth.role === "SUPPORT") {
      return apiError(403, "FORBIDDEN", "Support role cannot submit telemetry");
    }

    // 3. Deployment kill switch check
    if (isKillSwitchActive()) {
      return apiError(403, "KILL_SWITCH_ACTIVE", "AI telemetry is paused by kill switch");
    }

    // 4. Bounded body size check
    const contentLength = request.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_TELEMETRY_BODY_BYTES) {
      return apiError(413, "PAYLOAD_TOO_LARGE", "Telemetry payload exceeds maximum allowed size");
    }

    const rawText = await request.text();
    if (rawText.length > MAX_TELEMETRY_BODY_BYTES) {
      return apiError(413, "PAYLOAD_TOO_LARGE", "Telemetry payload exceeds maximum allowed size");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return apiError(400, "BAD_REQUEST", "Invalid JSON body");
    }

    // 5. Strict schema validation (rejects prompts, completions, PII, currency, IDs)
    const validation = validateTelemetryPayload(parsed);
    if (!validation.valid) {
      return apiError(400, "INVALID_TELEMETRY", validation.error);
    }

    // 6. Record events into process-local bounded telemetry collector
    let recorded = 0;
    for (const event of validation.events) {
      const ok = recordAiTelemetry(auth.businessId, event);
      if (ok) recorded++;
    }

    return apiOk({ recorded });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request, "reports.view");

    if (isKillSwitchActive()) {
      return apiError(403, "KILL_SWITCH_ACTIVE", "AI telemetry is paused by kill switch");
    }

    const url = new URL(request.url);
    const scope = url.searchParams.get("scope");

    if (scope === "global") {
      // Global counters require Admin or Owner
      if ((auth.role as string) !== "ADMIN" && auth.role !== "OWNER") {
        return apiError(403, "FORBIDDEN", "Global telemetry counters require Admin or Owner role");
      }
      return apiOk({
        scope: "global",
        counters: getGlobalAiTelemetryCounters(),
      });
    }

    // Tenant-isolated counters
    return apiOk({
      scope: "tenant",
      counters: getTenantAiTelemetryCounters(auth.businessId),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
