import { apiError, apiOk, handleApiError, requireAuth } from "../../_lib";
import { getAiConsent, setAiConsent, revokeAiConsent, validateConsentState, NARRATION_EGRESS_CLASSES } from "@/lib/server/ai/consent";
import { z } from "zod";

const consentInputSchema = z.object({
  narrationEnabled: z.boolean(),
  providerEnabled: z.boolean(),
  modelId: z.string().trim().optional().nullable(),
}).strict();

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
    const auth = await requireAuth(request, "settings.manage", { mutation: true });
    if (auth.role !== "OWNER") {
      return apiError(403, "FORBIDDEN", "Owner permission required");
    }

    const businessId = auth.businessId;
    if (!businessId) {
      return apiError(400, "BAD_REQUEST", "No business context");
    }

    // Strict bounded input validation with Zod
    const json = await request.json();
    const parseResult = consentInputSchema.safeParse(json);
    if (!parseResult.success) {
      return apiError(400, "BAD_REQUEST", "Invalid request body");
    }
    const { narrationEnabled, providerEnabled, modelId } = parseResult.data;

    // Validate consent state (server-owned model pin, unknown keys rejected by strict schema)
    const invalid = validateConsentState({
      narrationEnabled,
      providerEnabled,
      modelId: modelId ?? null,
    });
    if (invalid) {
      return apiError(400, "BAD_REQUEST", invalid);
    }

    const consent = await setAiConsent({
      businessId,
      narrationEnabled,
      providerEnabled,
      actorId: auth.userId,
      modelId: modelId ?? null,
    });

    return apiOk(consent);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireAuth(request, "settings.manage", { mutation: true });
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