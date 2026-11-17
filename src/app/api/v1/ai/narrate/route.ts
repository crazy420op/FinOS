import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import { getAiConsent } from "@/lib/server/ai/consent";
import { 
  getNarration, 
  type NarrationInput, 
  NARRATION_TIMEOUT_MS,
  checkNarrationRateLimit,
  isReleaseEligible,
  readNarrationRequest,
} from "@/lib/server/copilot/narrative";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildAttentionSignals, isValidPeriod } from "@/lib/server/ai/signals";
import { signalSnapshotIdentity } from "@/lib/ai/signals";
import { kolkataToday } from "@/lib/server/ai/signals";

// Valid signal IDs that can be narrated (GST readiness is explicitly excluded from provider calls)
const NARRABLE_SIGNAL_IDS = Object.freeze([
  "receivables.overdue",
  "money.unmatched",
  "stock.low",
  "payables.due",
  "period.close",
  // "gst.readiness" is intentionally excluded — GST readiness NEVER calls provider
]);

export const runtime = "nodejs";

// Optional narration endpoint (P5). Requires:
// - reports.view permission with mutation:true (CSRF enforced for session auth)
// - AI_NARRATION=pilot deployment flag
// - FINOS_COPILOT_PROVIDER_ENABLED=true
// - FINOS_AI_PROVIDER_DPA_SIGNED=true OR FINOS_AI_RELEASE_ELIGIBLE=true (release eligibility gate)
// - Owner consent for narration (narrationEnabled) and provider (providerEnabled) with pinned model
// - Signal must exist and be narratable (GST readiness excluded)
// - Per-business rate limit enforced (bounded store with expired eviction)
// - Consent pinned model must equal configured server model
// - Request body strictly limited to 1024 bytes, only signalId/period/locale accepted
// Returns the deterministic template if narration is unavailable, fails, or disabled.
export async function POST(request: Request) {
  try {
    // 1. Auth with mutation:true (enforces CSRF for session auth, denies API keys for mutation)
    const auth = await requireAuth(request, "reports.view", { mutation: true });
    const businessId = auth.businessId;

    // 2. Deny SUPPORT role explicitly (SUPPORT has reports.view but must not access narration)
    if (auth.role === "SUPPORT") {
      return apiError(403, "FORBIDDEN", "Support role cannot access narration");
    }

    // 3. Check deployment flags: AI_NARRATION=pilot + FINOS_COPILOT_PROVIDER_ENABLED=true
    const aiNarrationMode = (process.env.AI_NARRATION ?? "off").trim();
    const providerEnabledFlag = (process.env.FINOS_COPILOT_PROVIDER_ENABLED ?? "false").trim() === "true";
    if (aiNarrationMode !== "pilot" || !providerEnabledFlag) {
      return apiError(404, "NARRATION_DISABLED", "Narration not available");
    }

    // 4. Check release eligibility gate: FINOS_AI_PROVIDER_DPA_SIGNED=true OR FINOS_AI_RELEASE_ELIGIBLE=true
    if (!isReleaseEligible()) {
      return apiError(404, "NARRATION_DISABLED", "Narration not available: release eligibility not met");
    }

    // 5. Check AI_BRIEFING flag - if off, narration also off
    const aiBriefingMode = (process.env.AI_BRIEFING ?? "local").trim();
    if (aiBriefingMode === "off" || process.env.FINOS_AI_KILL_SWITCH === "true" || process.env.AI_KILL_SWITCH === "true") {
      return apiError(404, "NARRATION_DISABLED", "Narration not available");
    }

    // 6. Get consent
    const consent = await getAiConsent(businessId);
    if (!consent.narrationEnabled || !consent.providerEnabled || !consent.modelId) {
      return apiError(404, "NARRATION_DISABLED", "Narration not enabled for this business");
    }

    // 7. Enforce consent pinned model equals configured server model
    const configuredModel = (process.env.COPILOT_MODEL ?? "").trim();
    if (!configuredModel || consent.modelId !== configuredModel) {
      return apiError(404, "NARRATION_DISABLED", "Narration not available: model mismatch");
    }

    // 8. Per-business rate limit (bounded store with expired eviction)
    if (!checkNarrationRateLimit(businessId)) {
      return apiError(429, "RATE_LIMITED", "Too many narration requests. Try again later.");
    }

    // 9. Read request body with strict 1024 byte limit and strict schema validation
    const body = await readNarrationRequest(request);
    if (!body) {
      return apiError(400, "BAD_REQUEST", "Invalid request: malformed JSON, unknown keys, or missing fields");
    }
    const { signalId, period, locale } = body;

    // 10. Validate signalId is narratable (excludes gst.readiness)
    if (!NARRABLE_SIGNAL_IDS.includes(signalId)) {
      return apiError(400, "BAD_REQUEST", "Invalid or non-narratable signalId");
    }

    // 11. Validate period is not in future
    if (!isValidPeriod(period)) {
      return apiError(400, "BAD_REQUEST", "Invalid period format");
    }
    const today = kolkataToday();
    if (period > today.slice(0, 7)) {
      return apiError(400, "BAD_REQUEST", "Period cannot be in the future");
    }

    // 12. Recompute signal from loadWorkspace + buildAttentionSignals — NEVER accept caller facts
    const workspace = await loadWorkspace(businessId);
    if (!workspace) {
      return apiError(400, "BAD_REQUEST", "Workspace not found");
    }
    const feed = buildAttentionSignals(workspace, period);
    const signal = feed.signals.find((s) => s.id === signalId);
    if (!signal) {
      return apiError(404, "NOT_FOUND", "Signal not found or not active for this period");
    }

    // 13. Get narration with structured identity (template always rendered server-side from scaffold)
    const result = await getNarration(
      { category: signalId, locale },
      signal,
      locale,
      consent.modelId,
      consent.narrationEnabled,
      consent.providerEnabled,
    );

    return apiOk({
      narration: result.narration,
      source: result.source,
      signalId: result.signalId,
      period: result.period,
      locale: result.locale,
      asOf: result.asOf,
      snapshotIdentity: signalSnapshotIdentity(signal),
      assisted: result.assisted,
      ...(result.verifiedPin ? { verifiedPin: result.verifiedPin } : {}),
    });
  } catch (error) {
    return handleApiError(error);
  }
}