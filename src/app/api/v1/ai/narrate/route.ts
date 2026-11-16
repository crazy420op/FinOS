import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import { getAiConsent } from "@/lib/server/ai/consent";
import { getNarration, type NarrationInput, NARRATION_TIMEOUT_MS } from "@/lib/server/copilot/narrative";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildAttentionSignals, isValidPeriod } from "@/lib/server/ai/signals";
import { z } from "zod";

// Strict request schema: ONLY signalId, period, locale. No template, no facts, no asOf, no unknown keys.
const narrateRequestSchema = z.object({
  signalId: z.string(),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  locale: z.enum(["en", "hi"]), // actual contract: en/hi only
}).strict();

// Valid signal IDs that can be narrated (GST readiness is explicitly excluded from provider calls)
const NARRABLE_SIGNAL_IDS = Object.freeze([
  "receivables.overdue",
  "money.unmatched",
  "stock.low",
  "payables.due",
  "period.close",
  // "gst.readiness" is intentionally excluded — GST readiness NEVER calls provider
]);

// Per-business rate limit: max 30 narration requests per minute per business
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const rateLimitStore = new Map<string, { count: number; windowStart: number }>();

// Test-only reset function
export function __resetRateLimitForTest(): void {
  rateLimitStore.clear();
}

function checkRateLimit(businessId: string): boolean {
  const now = Date.now();
  const entry = rateLimitStore.get(businessId);
  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    rateLimitStore.set(businessId, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

// Build deterministic template from signal facts (server-owned, no caller input)
function buildTemplateFromSignal(signal: { id: string; facts: Array<{ label: string; value: string }>; next: { label: string } }): string {
  const factStrings = signal.facts.map((f) => `${f.label}: ${f.value}`).join("; ");
  return `${signal.id} — ${factStrings}. ${signal.next.label}.`;
}

export const runtime = "nodejs";

// Optional narration endpoint (P5). Requires:
// - reports.view permission with mutation:true (CSRF enforced for session auth)
// - AI_NARRATION=pilot deployment flag
// - FINOS_COPILOT_PROVIDER_ENABLED=true
// - Owner consent for narration (narrationEnabled) and provider (providerEnabled) with pinned model
// - Signal must exist and be narratable (GST readiness excluded)
// - Per-business rate limit enforced
// - Consent pinned model must equal configured server model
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

    // 4. Check AI_BRIEFING flag - if off, narration also off
    const aiBriefingMode = (process.env.AI_BRIEFING ?? "local").trim();
    if (aiBriefingMode === "off") {
      return apiError(404, "NARRATION_DISABLED", "Narration not available");
    }

    // 5. Get consent
    const consent = await getAiConsent(businessId);
    if (!consent.narrationEnabled || !consent.providerEnabled || !consent.modelId) {
      return apiError(404, "NARRATION_DISABLED", "Narration not enabled for this business");
    }

    // 6. Enforce consent pinned model equals configured server model
    const configuredModel = (process.env.COPILOT_MODEL ?? "").trim();
    if (!configuredModel || consent.modelId !== configuredModel) {
      return apiError(404, "NARRATION_DISABLED", "Narration not available: model mismatch");
    }

    // 7. Per-business rate limit
    if (!checkRateLimit(businessId)) {
      return apiError(429, "RATE_LIMITED", "Too many narration requests. Try again later.");
    }

    // 8. Strict request validation with Zod (rejects unknown keys, wrong types, missing fields)
    let json: unknown;
    try {
      json = await request.json();
    } catch {
      return apiError(400, "BAD_REQUEST", "Malformed JSON body");
    }
    const parseResult = narrateRequestSchema.safeParse(json);
    if (!parseResult.success) {
      return apiError(400, "BAD_REQUEST", "Invalid request: " + parseResult.error.issues.map(e => e.message).join("; "));
    }
    const { signalId, period, locale } = parseResult.data;

    // 9. Validate signalId is narratable (excludes gst.readiness)
    if (!NARRABLE_SIGNAL_IDS.includes(signalId)) {
      return apiError(400, "BAD_REQUEST", "Invalid or non-narratable signalId");
    }

    // 10. Validate period is not in future
    if (!isValidPeriod(period)) {
      return apiError(400, "BAD_REQUEST", "Invalid period format");
    }
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date());
    if (period > today.slice(0, 7)) {
      return apiError(400, "BAD_REQUEST", "Period cannot be in the future");
    }

    // 11. Recompute signal from loadWorkspace + buildAttentionSignals — NEVER accept caller facts
    const workspace = await loadWorkspace(businessId);
    if (!workspace) {
      return apiError(400, "BAD_REQUEST", "Workspace not found");
    }
    const feed = buildAttentionSignals(workspace, period);
    const signal = feed.signals.find((s) => s.id === signalId);
    if (!signal) {
      return apiError(404, "NOT_FOUND", "Signal not found or not active for this period");
    }

    // 12. Build deterministic template server-side from signal facts
    const template = buildTemplateFromSignal(signal);

    // 13. Prepare narration input (category + locale ONLY — no template sent to provider)
    const narrationInput: NarrationInput = {
      category: signalId,
      locale,
    };

    // 14. Get narration (with 2.5s timeout, no retries, fallback to template)
    const narration = await getNarration(
      narrationInput,
      template,
      consent.modelId,
      consent.narrationEnabled,
      consent.providerEnabled,
    );

    return apiOk({ narration, source: narration === template ? "template" : "provider" });
  } catch (error) {
    return handleApiError(error);
  }
}