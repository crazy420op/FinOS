import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import {
  MAX_TELEMETRY_BODY_BYTES,
  validateTelemetryPayload,
} from "@/lib/ai/telemetrySchema";
import {
  getTenantAiTelemetryCounters,
  recordAiTelemetry,
} from "@/lib/server/ai/telemetry";
import { readLimitedText } from "@/lib/server/requestBody";

export const runtime = "nodejs";

function isKillSwitchActive(): boolean {
  return (
    process.env.FINOS_AI_KILL_SWITCH === "true" ||
    process.env.AI_KILL_SWITCH === "true" ||
    (process.env.AI_BRIEFING ?? "local").trim() === "off"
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

    // 4. Bounded body size check via streaming limit
    const rawText = await readLimitedText(request, MAX_TELEMETRY_BODY_BYTES);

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
      if (!ok) {
        return apiError(429, "RATE_LIMITED", "AI telemetry rate limit exceeded. Try again later.");
      }
      recorded++;
    }

    return apiOk({ recorded });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request, "reports.view");

    // Deny SUPPORT role explicitly
    if (auth.role === "SUPPORT") {
      return apiError(403, "FORBIDDEN", "Support role cannot view telemetry");
    }

    if (isKillSwitchActive()) {
      return apiError(403, "KILL_SWITCH_ACTIVE", "AI telemetry is paused by kill switch");
    }

    const url = new URL(request.url);
    const scope = url.searchParams.get("scope");

    if (scope === "global") {
      return apiError(403, "FORBIDDEN", "Global telemetry scope is not accessible via HTTP API");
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
