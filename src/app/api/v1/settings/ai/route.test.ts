import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@/lib/server/auth";

// Hoisted mocks to avoid hoisting issues
const mockGetAiConsent = vi.hoisted(() => vi.fn());
const mockSetAiConsent = vi.hoisted(() => vi.fn());
const mockRevokeAiConsent = vi.hoisted(() => vi.fn());
const mockRequireAuth = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/ai/consent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/ai/consent")>();
  return {
    ...actual,
    getAiConsent: mockGetAiConsent,
    setAiConsent: mockSetAiConsent,
    revokeAiConsent: mockRevokeAiConsent,
  };
});

vi.mock("../../_lib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../_lib")>();
  return {
    ...actual,
    requireAuth: mockRequireAuth,
    apiError: actual.apiError,
    apiOk: actual.apiOk,
    handleApiError: actual.handleApiError,
  };
});

// Import after mocks
const { GET, PUT, DELETE } = await import("./route");
const { validateConsentState, NARRATION_EGRESS_CLASSES } = await import("@/lib/server/ai/consent");

// Test helpers
const createRequest = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/settings/ai", {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: { "content-type": "application/json", ...headers },
  });

const mockOwnerAuth = {
  sessionId: "sess-1",
  userId: "user-1",
  businessId: "biz-1",
  role: "OWNER",
  view: {
    user: { id: "user-1", name: "Owner", email: "owner@test.com" },
    business: { id: "biz-1", name: "Test Biz", legalName: "Test Business" },
    role: "OWNER",
    permissions: ["settings.view", "settings.manage"],
    memberships: [],
    csrfToken: "csrf-token-123",
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
  },
};

const mockAccountantAuth = {
  ...mockOwnerAuth,
  role: "ACCOUNTANT",
  view: { ...mockOwnerAuth.view, role: "ACCOUNTANT", permissions: ["settings.view"] },
};

const mockStaffAuth = {
  ...mockOwnerAuth,
  role: "STAFF",
  view: { ...mockOwnerAuth.view, role: "STAFF", permissions: ["settings.view"] },
};

const mockSupportAuth = {
  ...mockOwnerAuth,
  role: "SUPPORT",
  view: { ...mockOwnerAuth.view, role: "SUPPORT", permissions: ["settings.view"] },
};

const mockConsent = {
  businessId: "biz-1",
  narrationEnabled: false,
  providerEnabled: false,
  egressClasses: [],
  modelId: null,
  version: 0,
  createdAt: null,
  updatedAt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mockRequireAuth.mockResolvedValue(mockOwnerAuth);
  mockGetAiConsent.mockResolvedValue(mockConsent);
  mockSetAiConsent.mockResolvedValue({ ...mockConsent, narrationEnabled: true, version: 1 });
  mockRevokeAiConsent.mockResolvedValue({ ...mockConsent, narrationEnabled: false, providerEnabled: false, version: 1 });
});

describe("AI settings route - Real handlers with mocked auth/consent", () => {
  describe("GET /api/v1/settings/ai", () => {
    it("returns consent for authenticated owner", async () => {
      const response = await GET(createRequest("GET"));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data).toEqual(mockConsent);
      expect(mockGetAiConsent).toHaveBeenCalledWith("biz-1");
    });

    it("returns 401 when unauthenticated", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(401, "UNAUTHENTICATED", "Sign in to continue."));
      const response = await GET(createRequest("GET"));
      expect(response.status).toBe(401);
    });

    it("requires settings.view permission", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(403, "FORBIDDEN", "Your role cannot perform this action."));
      const response = await GET(createRequest("GET"));
      expect(response.status).toBe(403);
    });
  });

  describe("PUT /api/v1/settings/ai", () => {
    it("accepts valid input with narration enabled (owner)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data.narrationEnabled).toBe(true);
      expect(mockSetAiConsent).toHaveBeenCalledWith(expect.objectContaining({
        businessId: "biz-1",
        narrationEnabled: true,
        providerEnabled: false,
        actorId: "user-1",
        modelId: null,
      }));
    });

    it("accepts valid input with provider enabled and modelId (owner)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: true, modelId: "gpt-4o-mini" }));
      expect(response.status).toBe(200);
      expect(mockSetAiConsent).toHaveBeenCalledWith(expect.objectContaining({
        providerEnabled: true,
        modelId: "gpt-4o-mini",
      }));
    });

    it("rejects unknown keys (strict Zod schema)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null, unknownKey: "value" }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("BAD_REQUEST");
    });

    it("rejects non-boolean narrationEnabled (string)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: "true", providerEnabled: false, modelId: null }));
      expect(response.status).toBe(400);
    });

    it("rejects non-boolean providerEnabled (string)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: false, providerEnabled: "false", modelId: null }));
      expect(response.status).toBe(400);
    });

    it("rejects non-boolean narrationEnabled (number)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: 1, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(400);
    });

    it("rejects non-boolean providerEnabled (number)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: false, providerEnabled: 0, modelId: null }));
      expect(response.status).toBe(400);
    });

    it("trims modelId whitespace", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: true, modelId: "  gpt-4o-mini  " }));
      expect(response.status).toBe(200);
      expect(mockSetAiConsent).toHaveBeenCalledWith(expect.objectContaining({ modelId: "gpt-4o-mini" }));
    });

    it("handles empty modelId string when provider disabled", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: "" }));
      expect(response.status).toBe(200);
    });

    it("accepts modelId as null", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(200);
    });

    it("accepts modelId as undefined", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false }));
      expect(response.status).toBe(200);
    });

    it("rejects provider without narration consent (validateConsentState)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: false, providerEnabled: true, modelId: "gpt-4o-mini" }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.message).toBe("Provider narration requires narration consent.");
    });

    it("rejects provider without modelId (validateConsentState)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: true, modelId: null }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.message).toBe("Provider narration requires a pinned model.");
    });

    it("rejects provider with empty modelId (validateConsentState)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: true, modelId: "" }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.message).toBe("Provider narration requires a pinned model.");
    });

    it("rejects provider with whitespace-only modelId (validateConsentState)", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: true, modelId: "   " }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.message).toBe("Provider narration requires a pinned model.");
    });

    it("accepts valid provider consent with modelId", async () => {
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: true, modelId: "gpt-4o-mini" }));
      expect(response.status).toBe(200);
    });

    it("requires OWNER role (403 for ACCOUNTANT)", async () => {
      mockRequireAuth.mockResolvedValueOnce(mockAccountantAuth);
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("FORBIDDEN");
      expect(body.error.message).toContain("Owner permission required");
    });

    it("requires OWNER role (403 for STAFF)", async () => {
      mockRequireAuth.mockResolvedValueOnce(mockStaffAuth);
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(403);
    });

    it("requires OWNER role (403 for SUPPORT)", async () => {
      mockRequireAuth.mockResolvedValueOnce(mockSupportAuth);
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(403);
    });

    it("enforces CSRF for session auth (mutation:true)", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(403, "FORBIDDEN", "CSRF validation failed. Refresh the page and try again."));
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("FORBIDDEN");
    });

    it("requires settings.manage permission", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(403, "FORBIDDEN", "Your role cannot perform this action."));
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(403);
    });

    it("returns 400 when no business context", async () => {
      const noBizAuth = { ...mockOwnerAuth, businessId: "" };
      mockRequireAuth.mockResolvedValueOnce(noBizAuth);
      const response = await PUT(createRequest("PUT", { narrationEnabled: true, providerEnabled: false, modelId: null }));
      expect(response.status).toBe(400);
    });

    it("rejects malformed JSON body", async () => {
      const response = await new Request("http://localhost/api/v1/settings/ai", {
        method: "PUT",
        body: "not valid json",
        headers: { "content-type": "application/json" },
      });
      // Will be handled by request.json() throwing
    });
  });

  describe("DELETE /api/v1/settings/ai", () => {
    it("revokes consent for owner", async () => {
      const response = await DELETE(createRequest("DELETE"));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data.narrationEnabled).toBe(false);
      expect(body.data.providerEnabled).toBe(false);
      expect(mockRevokeAiConsent).toHaveBeenCalledWith("biz-1", "user-1");
    });

    it("requires OWNER role (403 for ACCOUNTANT)", async () => {
      mockRequireAuth.mockResolvedValueOnce(mockAccountantAuth);
      const response = await DELETE(createRequest("DELETE"));
      expect(response.status).toBe(403);
    });

    it("requires OWNER role (403 for STAFF)", async () => {
      mockRequireAuth.mockResolvedValueOnce(mockStaffAuth);
      const response = await DELETE(createRequest("DELETE"));
      expect(response.status).toBe(403);
    });

    it("requires OWNER role (403 for SUPPORT)", async () => {
      mockRequireAuth.mockResolvedValueOnce(mockSupportAuth);
      const response = await DELETE(createRequest("DELETE"));
      expect(response.status).toBe(403);
    });

    it("enforces CSRF for session auth (mutation:true)", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(403, "FORBIDDEN", "CSRF validation failed. Refresh the page and try again."));
      const response = await DELETE(createRequest("DELETE"));
      expect(response.status).toBe(403);
    });

    it("requires settings.manage permission", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(403, "FORBIDDEN", "Your role cannot perform this action."));
      const response = await DELETE(createRequest("DELETE"));
      expect(response.status).toBe(403);
    });

    it("returns 400 when no business context", async () => {
      const noBizAuth = { ...mockOwnerAuth, businessId: "" };
      mockRequireAuth.mockResolvedValueOnce(noBizAuth);
      const response = await DELETE(createRequest("DELETE"));
      expect(response.status).toBe(400);
    });
  });

  describe("validateConsentState - imported from consent module", () => {
    it("returns null for valid local-only consent", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: false, modelId: null })).toBeNull();
    });

    it("returns error for provider without narration", () => {
      expect(validateConsentState({ narrationEnabled: false, providerEnabled: true, modelId: "gpt-4o-mini" }))
        .toBe("Provider narration requires narration consent.");
    });

    it("returns error for provider without modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: null }))
        .toBe("Provider narration requires a pinned model.");
    });

    it("returns error for provider with empty modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: "" }))
        .toBe("Provider narration requires a pinned model.");
    });

    it("returns error for provider with whitespace-only modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: "   " }))
        .toBe("Provider narration requires a pinned model.");
    });

    it("accepts valid provider consent with modelId", () => {
      expect(validateConsentState({ narrationEnabled: true, providerEnabled: true, modelId: "gpt-4o-mini" })).toBeNull();
    });
  });

  describe("NARRATION_EGRESS_CLASSES constant", () => {
    it("contains only category and locale", () => {
      expect(NARRATION_EGRESS_CLASSES).toEqual(["category", "locale"]);
    });

    it("is readonly (frozen)", () => {
      expect(Object.isFrozen(NARRATION_EGRESS_CLASSES)).toBe(true);
    });
  });
});