import { apiError, apiOk, handleApiError, requireAuth } from "../_lib";
import { getUsageSnapshot, consumeTokens, checkCapabilityLimit, recordUsage } from "@/lib/server/tokeneconomizer";
import { getAiConsent } from "@/lib/server/ai/consent";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request, "reports.view");
    const businessId = auth.businessId;

    const budget = await getUsageSnapshot(businessId, "signals");
    const consent = await getAiConsent(businessId);

    return apiOk({
      budget,
      consent,
      canUseNarration: consent.narrationEnabled,
      canUseProvider: consent.providerEnabled,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request, "reports.view");
    const businessId = auth.businessId;

    const { capability, tokens, simulate = false } = await request.json();
    if (!capability || typeof tokens !== 'number' || tokens <= 0) {
      return apiError(400, "BAD_REQUEST", "Invalid request");
    }

    const consent = await getAiConsent(businessId);
    const capabilityAlloc = await checkCapabilityLimit(businessId, capability, 1);

    if (!capabilityAlloc.allowed) {
      return apiError(403, "CAPABILITY_EXCEEDED", "Capability limit exceeded", {
        remaining: capabilityAlloc.remaining,
        resetIn: capabilityAlloc.resetIn,
      });
    }

    if (!simulate) {
      const budgetCheck = await consumeTokens(businessId, capability, tokens);
      if (!budgetCheck.allowed) {
        return apiError(403, "BUDGET_EXCEEDED", "Token budget exceeded", {
          remaining: budgetCheck.remaining,
          resetIn: budgetCheck.resetIn,
        });
      }
    }

    await recordUsage(businessId, capability, tokens, true);

    return apiOk({ success: true });
  } catch (error) {
    return handleApiError(error);
  }
}