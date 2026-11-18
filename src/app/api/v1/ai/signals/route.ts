import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import { buildAttentionSignals, isValidPeriod, kolkataToday } from "@/lib/server/ai/signals";
import { loadWorkspace } from "@/lib/server/workspace";
import { getAiConsent } from "@/lib/server/ai/consent";
import { isReleaseEligible } from "@/lib/server/copilot/narrative";

export const runtime = "nodejs";

// The merchant briefing is a session surface. API keys do not get it: a card is
// for a human who can open the source, not for a machine integration.
// Deterministic local signals are available with reports.view permission only.
// Narration consent (P5) is separate and not required for local signals (P2/P3/P4).
export async function GET(request: Request) {
  try {
    // Kill switch: AI_BRIEFING=off disables the entire briefing feed
    const aiBriefingMode = (process.env.AI_BRIEFING ?? "local").trim();
    if (aiBriefingMode === "off") {
      return apiError(404, "NOT_FOUND", "AI briefing is disabled");
    }

    const auth = await requireAuth(request, "reports.view");
    const businessId = auth.businessId;

    const consent = await getAiConsent(businessId);
    // Local deterministic signals (P2/P3/P4) require only reports.view permission.
    // Narration consent (P5) is only required for provider-backed narration.
    // The kill switch is consent.narrationEnabled=false which stops provider calls,
    // but local signals remain available as long as reports.view is granted.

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
      const feed = buildAttentionSignals(workspace, period);

      // Capability flags computed from consent + deployment environment
      const aiNarrationMode = (process.env.AI_NARRATION ?? "off").trim();
      const providerEnabledFlag = (process.env.FINOS_COPILOT_PROVIDER_ENABLED ?? "false").trim() === "true";
      const aiBriefingMode = (process.env.AI_BRIEFING ?? "local").trim();
      const configuredModel = (process.env.COPILOT_MODEL ?? "").trim();
      const releaseEligible = isReleaseEligible();

      const narrationAvailable =
        Boolean(consent.narrationEnabled) &&
        Boolean(consent.providerEnabled) &&
        Boolean(consent.modelId) &&
        Boolean(configuredModel) &&
        consent.modelId === configuredModel &&
        aiNarrationMode === "pilot" &&
        providerEnabledFlag &&
        aiBriefingMode !== "off" &&
        releaseEligible;

      return apiOk({
        ...feed,
        capabilities: { narrationAvailable },
      });
    } catch (e) {
      console.error("Signal generation failed", e);
      return apiError(500, "INTERNAL_ERROR", "Signal generation failed");
    }
  } catch (error) {
    return handleApiError(error);
  }
}