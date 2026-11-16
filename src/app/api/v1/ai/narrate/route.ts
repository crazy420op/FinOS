import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import { getAiConsent } from "@/lib/server/ai/consent";
import { getNarration, type NarrationInput } from "@/lib/server/copilot/narrative";

export const runtime = "nodejs";

// Optional narration endpoint (P5). Requires:
// - reports.view permission (to read the signal)
// - Owner consent for narration (narrationEnabled)
// - Owner consent for provider (providerEnabled) with pinned model
// Returns the deterministic template if narration is unavailable or fails.
export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request, "reports.view");
    const businessId = auth.businessId;

    const consent = await getAiConsent(businessId);
    if (!consent.narrationEnabled || !consent.providerEnabled || !consent.modelId) {
      return apiError(404, "NARRATION_DISABLED", "Narration not enabled for this business");
    }

    const json = await request.json();
    const { signalId, period, locale, template } = json as {
      signalId: string;
      period: string;
      locale: string;
      template: string;
    };

    if (!signalId || !period || !locale || !template) {
      return apiError(400, "BAD_REQUEST", "Missing required fields: signalId, period, locale, template");
    }

    // Validate signalId is known
    const validSignalIds = [
      "receivables.overdue",
      "money.unmatched",
      "gst.readiness",
      "stock.low",
      "payables.due",
      "period.close",
    ];
    if (!validSignalIds.includes(signalId)) {
      return apiError(400, "BAD_REQUEST", "Invalid signalId");
    }

    // Validate locale
    const validLocales = ["en", "hi", "ta", "mr"];
    if (!validLocales.includes(locale)) {
      return apiError(400, "BAD_REQUEST", "Invalid locale");
    }

    // Validate period format
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return apiError(400, "BAD_REQUEST", "Invalid period format");
    }

    const narrationInput: NarrationInput = {
      template,
      category: signalId,
      locale,
    };

    const narration = await getNarration(
      narrationInput,
      consent.modelId,
      consent.narrationEnabled,
      consent.providerEnabled,
    );

    return apiOk({ narration, source: narration === template ? "template" : "provider" });
  } catch (error) {
    return handleApiError(error);
  }
}