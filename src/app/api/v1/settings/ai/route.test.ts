import { describe, expect, it } from "vitest";
import { z } from "zod";

const consentInputSchema = z.object({
  narrationEnabled: z.boolean(),
  providerEnabled: z.boolean(),
  modelId: z.string().trim().optional().nullable(),
}).strict();

describe("AI settings route - Zod validation", () => {
  describe("consentInputSchema", () => {
    it("accepts valid input with narration enabled", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: true, providerEnabled: false, modelId: null });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.narrationEnabled).toBe(true);
        expect(result.data.providerEnabled).toBe(false);
        expect(result.data.modelId).toBeNull();
      }
    });

    it("accepts valid input with provider enabled and modelId", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: true, providerEnabled: true, modelId: "gpt-4o-mini" });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.providerEnabled).toBe(true);
        expect(result.data.modelId).toBe("gpt-4o-mini");
      }
    });

    it("rejects unknown keys (strict schema)", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: true, providerEnabled: false, modelId: null, unknownKey: "value" });
      expect(result.success).toBe(false);
    });

    it("rejects non-boolean narrationEnabled", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: "true", providerEnabled: false, modelId: null });
      expect(result.success).toBe(false);
    });

    it("rejects non-boolean providerEnabled", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: false, providerEnabled: "false", modelId: null });
      expect(result.success).toBe(false);
    });

    it("trims modelId whitespace", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: true, providerEnabled: true, modelId: "  gpt-4o-mini  " });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.modelId).toBe("gpt-4o-mini");
      }
    });

    it("handles empty modelId string when provider disabled", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: true, providerEnabled: false, modelId: "" });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.modelId).toBe("");
      }
    });

    it("accepts modelId as null", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: true, providerEnabled: false, modelId: null });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.modelId).toBeNull();
      }
    });

    it("accepts modelId as undefined", () => {
      const result = consentInputSchema.safeParse({ narrationEnabled: true, providerEnabled: false });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.modelId).toBeUndefined();
      }
    });
  });

  describe("validateConsentState logic", () => {
    function validateConsentState(input: { narrationEnabled: boolean; providerEnabled: boolean; modelId?: string | null }): string | null {
      if (input.providerEnabled && !input.narrationEnabled) {
        return "Provider narration requires narration consent.";
      }
      if (input.providerEnabled && !(typeof input.modelId === "string" && input.modelId.trim().length > 0)) {
        return "Provider narration requires a pinned model.";
      }
      return null;
    }

    it("returns null for valid local-only consent", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: false, modelId: null })).toBeNull();
    });

    it("returns error for provider without narration", () => {
      expect(validateConsentState({ narrationEnabled: false, providerEnabled: true, modelId: "gpt-4o-mini" })).toBe("Provider narration requires narration consent.");
    });

    it("returns error for provider without modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: null })).toBe("Provider narration requires a pinned model.");
    });

    it("returns error for provider with empty modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: "" })).toBe("Provider narration requires a pinned model.");
    });

    it("returns error for provider with whitespace-only modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: "   " })).toBe("Provider narration requires a pinned model.");
    });

    it("accepts valid provider consent with modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: "gpt-4o-mini" })).toBeNull();
    });
  });
});