import { apiError, apiOk, handleApiError, requireAuth, setCors } from "../../_lib";
import { buildAttentionSignals, isValidPeriod, kolkataToday } from "@/lib/server/ai/signals";
import { loadWorkspace } from "@/lib/server/workspace";
import { getAiConsent } from "@/lib/server/ai/consent";
import { checkCapabilityLimit, recordUsage } from "@/lib/server/tokeneconomizer";

export const runtime = "nodejs";

// The merchant briefing is a session surface. API keys do not get it: a card is
// for a human who can open the source, not for a machine integration.
// TokenEconomizer integration: enforce per-business token budget before serving signals
export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request, "reports.view");
    const businessId = auth.businessId;

    const consent = await getAiConsent(businessId);
    // Allow signals if either local AI or provider is enabled
    // This is the AI_BRIEFING flag check - if AI is disabled, return 404
    if (!consent.narrationEnabled && !consent.providerEnabled) {
      return apiError(404, "AI_DISABLED", "AI disabled for this business");
    }

    // TokenEconomizer: check capability limit before expensive report reads
    const capabilityCheck = await checkCapabilityLimit(businessId, "signals", 1);
    if (!capabilityCheck.allowed) {
      return apiError(403, "CAPABILITY_EXCEEDED", "Signal capability limit exceeded", {
        remaining: capabilityCheck.remaining,
        resetIn: capabilityCheck.resetIn,
      });
    }

    const url = new URL(request.url);
    const period = url.searchParams.get("period");
    if (!period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return apiError(400, "BAD_REQUEST", "Invalid period format");
    }

    const workspace = await loadWorkspace(businessId);
    if (!workspace) {
      return apiError(400, "BAD_REQUEST", "Workspace not found");
    }

    try {
      const signals = buildAttentionSignals(workspace, period);
      await recordUsage(businessId, "signals", 10, true);
      return apiOk(signals);
    } catch (e) {
      console.error("Signal generation failed", e);
      await recordUsage(businessId, "signals", 10, false);
      return apiError(500, "INTERNAL_ERROR", "Signal generation failed");
    }
  } catch (error) {
    return handleApiError(error);
  }
}