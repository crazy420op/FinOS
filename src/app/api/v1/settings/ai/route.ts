import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import { getAiConsent, setAiConsent, revokeAiConsent, validateConsentState, NARRATION_EGRESS_CLASSES } from "@/lib/server/ai/consent";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request, "settings.view");
    const businessId = auth.businessId;

    const consent = await getAiConsent(businessId);
    return apiOk(consent);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await requireAuth(request, "settings.manage");
    if (auth.role !== "OWNER") {
      return apiError(403, "FORBIDDEN", "Owner permission required");
    }

    const businessId = auth.businessId;
    if (!businessId) {
      return apiError(400, "BAD_REQUEST", "No business context");
    }

    const { narrationEnabled, providerEnabled, modelId } = await request.json();

    // Validate consent state
    const invalid = validateConsentState({
      narrationEnabled: Boolean(narrationEnabled),
      providerEnabled: Boolean(providerEnabled),
      modelId,
    });
    if (invalid) {
      return apiError(400, "BAD_REQUEST", invalid);
    }

    const consent = await setAiConsent({
      businessId,
      narrationEnabled: Boolean(narrationEnabled),
      providerEnabled: Boolean(providerEnabled),
      actorId: auth.userId,
      modelId,
    });

    return apiOk(consent);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireAuth(request, "settings.manage");
    if (auth.role !== "OWNER") {
      return apiError(403, "FORBIDDEN", "Owner permission required");
    }

    const businessId = auth.businessId;
    if (!businessId) {
      return apiError(400, "BAD_REQUEST", "No business context");
    }

    const consent = await revokeAiConsent(businessId, auth.userId);

    return apiOk(consent);
  } catch (error) {
    return handleApiError(error);
  }
}