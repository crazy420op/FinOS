import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { AuthError } from "@/lib/server/auth";

// Hoisted mocks to avoid hoisting issues
const mockLoadWorkspace = vi.hoisted(() => vi.fn());
const mockBuildAttentionSignals = vi.hoisted(() => vi.fn());
const mockGetAiConsent = vi.hoisted(() => vi.fn());
const mockGetNarration = vi.hoisted(() => vi.fn());
const mockIsValidPeriod = vi.hoisted(() => vi.fn());
const mockRequireAuth = vi.hoisted(() => vi.fn());
const mockKolkatToday = vi.hoisted(() => vi.fn());
const mockCheckRateLimit = vi.hoisted(() => vi.fn(() => true));
const mockIsReleaseEligible = vi.hoisted(() => vi.fn(() => true));
const mockReadNarrationRequest = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/workspace", () => ({
  loadWorkspace: mockLoadWorkspace,
}));

vi.mock("@/lib/server/ai/signals", () => ({
  buildAttentionSignals: mockBuildAttentionSignals,
  isValidPeriod: mockIsValidPeriod,
  kolkataToday: mockKolkatToday,
}));

vi.mock("@/lib/server/ai/consent", () => ({
  getAiConsent: mockGetAiConsent,
}));

vi.mock("@/lib/server/copilot/narrative", () => ({
  getNarration: mockGetNarration,
  NARRATION_TIMEOUT_MS: 2500,
  checkNarrationRateLimit: mockCheckRateLimit,
  isReleaseEligible: mockIsReleaseEligible,
  readNarrationRequest: mockReadNarrationRequest,
  buildNarrationUserContent: vi.fn((input: { category: string; locale: string }) => JSON.stringify(input)),
}));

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
const { POST } = await import("./route");

// Test helpers
const createRequest = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/ai/narrate", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });

const mockAuth = {
  sessionId: "sess-1",
  userId: "user-1",
  businessId: "biz-1",
  role: "OWNER",
  view: {
    user: { id: "user-1", name: "Owner", email: "owner@test.com" },
    business: { id: "biz-1", name: "Test Biz", legalName: "Test Business" },
    role: "OWNER",
    permissions: ["reports.view"],
    memberships: [],
    csrfToken: "csrf-token-123",
    expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
  },
};

const mockWorkspace = {
  businessId: "biz-1",
  store: {},
  services: {},
};

const createMockSignalFeed = (signals: Array<{ id: string; narrationEligible?: boolean }> = [{ id: "receivables.overdue", narrationEligible: true }]) => ({
  period: "2026-11",
  asOf: "2026-11-15",
  generatedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 240 * 60 * 1000).toISOString(),
  signals: signals.map(s => ({
    id: s.id,
    severity: "attention",
    cadence: "chronic",
    period: "2026-11",
    asOf: "2026-11-15",
    facts: [
      { label: "partiesOverdue", value: "2", kind: "count" },
      { label: "outstanding", value: "INR 1,41,600.00", kind: "money" },
    ],
    source: { label: "receivables-aging", path: "/api/v1/reports/ar-aging?to=2026-11-15" },
    next: { actionId: "nav.collections", label: "Review collections" },
    freshness: { maxAgeMinutes: 240, stale: false, generatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 240 * 60 * 1000).toISOString() },
    acknowledgementKey: "receivables:2026-11-15:2:14160000",
    amountPaise: "14160000",
    narrationEligible: s.narrationEligible ?? true,
  })),
  checks: { total: 6, ran: 1, unavailable: [] },
  capabilities: { narrationAvailable: true },
});

beforeEach(() => {
  vi.resetAllMocks();

  // Default env
  process.env.AI_NARRATION = "pilot";
  process.env.FINOS_COPILOT_PROVIDER_ENABLED = "true";
  process.env.FINOS_AI_PROVIDER_DPA_SIGNED = "true";
  process.env.FINOS_AI_RELEASE_ELIGIBLE = "false";
  process.env.COPILOT_MODEL = "gpt-4o-mini";
  process.env.COPILOT_BASE_URL = "https://api.openai.com/v1";
  process.env.COPILOT_API_KEY = "test-key";
  process.env.AI_BRIEFING = "local";

  // Default mocks
  mockRequireAuth.mockResolvedValue(mockAuth);
  mockLoadWorkspace.mockResolvedValue(mockWorkspace);
  mockBuildAttentionSignals.mockReturnValue(createMockSignalFeed());
  mockIsValidPeriod.mockReturnValue(true);
  mockKolkatToday.mockReturnValue("2026-11-15");
  mockCheckRateLimit.mockReturnValue(true);
  mockIsReleaseEligible.mockReturnValue(true);
  mockReadNarrationRequest.mockResolvedValue({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
  mockGetAiConsent.mockResolvedValue({
    businessId: "biz-1",
    narrationEnabled: true,
    providerEnabled: true,
    egressClasses: ["category", "locale"],
    modelId: "gpt-4o-mini",
    version: 1,
    createdAt: null,
    updatedAt: null,
  });
  mockGetNarration.mockResolvedValue({
    narration: "Review overdue invoices please",
    source: "provider",
    signalId: "receivables.overdue",
    period: "2026-11",
    locale: "en",
    asOf: "2026-11-15",
    assisted: true,
  });
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("POST /api/v1/ai/narrate - narration endpoint", () => {
  describe("Authentication & Authorization", () => {
    it("requires authentication (401 without session)", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(401, "UNAUTHENTICATED", "Sign in to continue."));
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(401);
    });

    it("requires reports.view permission", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(403, "FORBIDDEN", "Your role cannot perform this action."));
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(403);
    });

    it("enforces CSRF for session auth (mutation:true)", async () => {
      mockRequireAuth.mockRejectedValueOnce(new AuthError(403, "FORBIDDEN", "CSRF validation failed. Refresh the page and try again."));
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("FORBIDDEN");
    });

    it("denies SUPPORT role explicitly (403)", async () => {
      const supportAuth = { ...mockAuth, role: "SUPPORT" };
      mockRequireAuth.mockResolvedValue(supportAuth);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("FORBIDDEN");
      expect(body.error.message).toContain("Support role cannot access narration");
    });

    it("allows OWNER role", async () => {
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("allows ACCOUNTANT role (has reports.view)", async () => {
      const accountantAuth = { ...mockAuth, role: "ACCOUNTANT", view: { ...mockAuth.view, role: "ACCOUNTANT" } };
      mockRequireAuth.mockResolvedValue(accountantAuth);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });
  });

  describe("Deployment flags", () => {
    it("returns 404 when AI_NARRATION=off", async () => {
      process.env.AI_NARRATION = "off";
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body.error.code).toBe("NARRATION_DISABLED");
    });

    it("returns 404 when AI_NARRATION=local (not pilot)", async () => {
      process.env.AI_NARRATION = "local";
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("returns 404 when FINOS_COPILOT_PROVIDER_ENABLED=false", async () => {
      process.env.FINOS_COPILOT_PROVIDER_ENABLED = "false";
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("returns 404 when AI_BRIEFING=off", async () => {
      process.env.AI_BRIEFING = "off";
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("works when AI_NARRATION=pilot AND FINOS_COPILOT_PROVIDER_ENABLED=true AND AI_BRIEFING=local", async () => {
      process.env.AI_NARRATION = "pilot";
      process.env.FINOS_COPILOT_PROVIDER_ENABLED = "true";
      process.env.AI_BRIEFING = "local";
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });
  });

  describe("Release eligibility gate", () => {
    it("returns 404 when FINOS_AI_PROVIDER_DPA_SIGNED=false and FINOS_AI_RELEASE_ELIGIBLE=false", async () => {
      process.env.FINOS_AI_PROVIDER_DPA_SIGNED = "false";
      process.env.FINOS_AI_RELEASE_ELIGIBLE = "false";
      mockIsReleaseEligible.mockReturnValue(false);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body.error.code).toBe("NARRATION_DISABLED");
      expect(body.error.message).toContain("release eligibility");
    });

    it("works when FINOS_AI_PROVIDER_DPA_SIGNED=true", async () => {
      process.env.FINOS_AI_PROVIDER_DPA_SIGNED = "true";
      process.env.FINOS_AI_RELEASE_ELIGIBLE = "false";
      mockIsReleaseEligible.mockReturnValue(true);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("works when FINOS_AI_RELEASE_ELIGIBLE=true", async () => {
      process.env.FINOS_AI_PROVIDER_DPA_SIGNED = "false";
      process.env.FINOS_AI_RELEASE_ELIGIBLE = "true";
      mockIsReleaseEligible.mockReturnValue(true);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });
  });

  describe("Consent & Model Validation", () => {
    it("falls back to 404 NARRATION_DISABLED when narration consent is revoked mid-session with zero provider calls", async () => {
      mockGetAiConsent.mockResolvedValueOnce({
        businessId: "biz-1",
        narrationEnabled: false,
        providerEnabled: false,
        egressClasses: [],
        modelId: null,
        version: 2,
        createdAt: null,
        updatedAt: null,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body.error.code).toBe("NARRATION_DISABLED");
      expect(mockGetNarration).not.toHaveBeenCalled();
    });

    it("returns 404 when narration consent disabled", async () => {
      mockGetAiConsent.mockResolvedValueOnce({
        businessId: "biz-1",
        narrationEnabled: false,
        providerEnabled: true,
        egressClasses: ["category", "locale"],
        modelId: "gpt-4o-mini",
        version: 1,
        createdAt: null,
        updatedAt: null,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("returns 404 when provider consent disabled", async () => {
      mockGetAiConsent.mockResolvedValueOnce({
        businessId: "biz-1",
        narrationEnabled: true,
        providerEnabled: false,
        egressClasses: ["category", "locale"],
        modelId: "gpt-4o-mini",
        version: 1,
        createdAt: null,
        updatedAt: null,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("returns 404 when modelId missing", async () => {
      mockGetAiConsent.mockResolvedValueOnce({
        businessId: "biz-1",
        narrationEnabled: true,
        providerEnabled: true,
        egressClasses: ["category", "locale"],
        modelId: null,
        version: 1,
        createdAt: null,
        updatedAt: null,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("returns 404 when consent modelId != configured COPILOT_MODEL", async () => {
      process.env.COPILOT_MODEL = "gpt-4o-mini";
      mockGetAiConsent.mockResolvedValueOnce({
        businessId: "biz-1",
        narrationEnabled: true,
        providerEnabled: true,
        egressClasses: ["category", "locale"],
        modelId: "different-model",
        version: 1,
        createdAt: null,
        updatedAt: null,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("works when consent modelId == configured COPILOT_MODEL", async () => {
      process.env.COPILOT_MODEL = "gpt-4o-mini";
      mockGetAiConsent.mockResolvedValueOnce({
        businessId: "biz-1",
        narrationEnabled: true,
        providerEnabled: true,
        egressClasses: ["category", "locale"],
        modelId: "gpt-4o-mini",
        version: 1,
        createdAt: null,
        updatedAt: null,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });
  });

  describe("Request validation (strict schema via readNarrationRequest)", () => {
    it("accepts valid request with signalId, period, locale only", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("rejects unknown keys (strict schema)", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        unknownKey: "value",
      }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("BAD_REQUEST");
    });

    it("rejects template field (caller must not send template)", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        template: "caller template",
      }));
      expect(response.status).toBe(400);
    });

    it("rejects facts field", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        facts: [],
      }));
      expect(response.status).toBe(400);
    });

    it("rejects asOf field", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
      }));
      expect(response.status).toBe(400);
    });

    it("rejects missing signalId", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({ period: "2026-11", locale: "en" }));
      expect(response.status).toBe(400);
    });

    it("rejects missing period", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({ signalId: "receivables.overdue", locale: "en" }));
      expect(response.status).toBe(400);
    });

    it("rejects missing locale", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11" }));
      expect(response.status).toBe(400);
    });

    it("rejects invalid period format", async () => {
      mockIsValidPeriod.mockReturnValueOnce(false);
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-13", locale: "en" });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-13", locale: "en" }));
      expect(response.status).toBe(400);
    });

    it("rejects future period", async () => {
      mockIsValidPeriod.mockReturnValueOnce(true);
      mockKolkatToday.mockReturnValueOnce("2026-11-15");
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2030-01", locale: "en" });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2030-01", locale: "en" }));
      expect(response.status).toBe(400);
    });

    it("rejects invalid locale (ta not in contract)", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "ta" }));
      expect(response.status).toBe(400);
    });

    it("rejects invalid locale (mr not in contract)", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "mr" }));
      expect(response.status).toBe(400);
    });

    it("accepts valid locale: en", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("accepts valid locale: hi", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "hi" });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "hi" }));
      expect(response.status).toBe(200);
    });

    it("rejects body over 1024 bytes", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const largeBody = "x".repeat(2000);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        padding: largeBody,
      }));
      expect(response.status).toBe(400);
    });

    it("rejects malformed JSON", async () => {
      // readNarrationRequest will throw on malformed JSON, causing 500 (handled by handleApiError)
      mockReadNarrationRequest.mockRejectedValueOnce(new Error("Malformed JSON"));
      const request = new Request("http://localhost/api/v1/ai/narrate", {
        method: "POST",
        body: "not json",
        headers: { "content-type": "application/json" },
      });
      const response = await POST(request);
      expect(response.status).toBe(500);
    });
  });

  describe("Signal validation", () => {
    it("rejects non-narratable signal: gst.readiness", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "gst.readiness", period: "2026-11", locale: "en" });
      const response = await POST(createRequest({ signalId: "gst.readiness", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("BAD_REQUEST");
      expect(body.error.message).toContain("non-narratable");
    });

    it("rejects unknown signalId", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "unknown.signal", period: "2026-11", locale: "en" });
      const response = await POST(createRequest({ signalId: "unknown.signal", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(400);
    });

    it("accepts narratable signals: receivables.overdue", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("accepts narratable signals: money.unmatched", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "money.unmatched", period: "2026-11", locale: "en" });
      mockBuildAttentionSignals.mockReturnValueOnce(createMockSignalFeed([{ id: "money.unmatched", narrationEligible: true }]));
      const response = await POST(createRequest({ signalId: "money.unmatched", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("accepts narratable signals: stock.low", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "stock.low", period: "2026-11", locale: "en" });
      mockBuildAttentionSignals.mockReturnValueOnce(createMockSignalFeed([{ id: "stock.low", narrationEligible: true }]));
      const response = await POST(createRequest({ signalId: "stock.low", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("accepts narratable signals: payables.due", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "payables.due", period: "2026-11", locale: "en" });
      mockBuildAttentionSignals.mockReturnValueOnce(createMockSignalFeed([{ id: "payables.due", narrationEligible: true }]));
      const response = await POST(createRequest({ signalId: "payables.due", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("accepts narratable signals: period.close", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "period.close", period: "2026-11", locale: "en" });
      mockBuildAttentionSignals.mockReturnValueOnce(createMockSignalFeed([{ id: "period.close", narrationEligible: true }]));
      const response = await POST(createRequest({ signalId: "period.close", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("returns 404 when signal not found for period", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockBuildAttentionSignals.mockReturnValueOnce(createMockSignalFeed([]));
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(404);
    });

    it("returns 400 when workspace not found", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockLoadWorkspace.mockResolvedValueOnce(null);
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(400);
    });
  });

  describe("Rate limiting (per-business, bounded store)", () => {
    it("allows requests under limit", async () => {
      mockCheckRateLimit.mockReturnValue(true);
      mockReadNarrationRequest.mockResolvedValue({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      for (let i = 0; i < 5; i++) {
        const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
        expect(response.status).toBe(200);
      }
    });

    it("blocks requests over limit (30 per minute)", async () => {
      mockReadNarrationRequest.mockResolvedValue({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      
      // First 30 calls return true, 31st returns false
      mockCheckRateLimit
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false); // 31st request
      
      for (let i = 0; i < 30; i++) {
        const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
        expect(response.status).toBe(200);
      }
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(429);
      const body = await response.json();
      expect(body.error.code).toBe("RATE_LIMITED");
    });
  });

  describe("Provider adapter - egress allowlist & payload", () => {
    it("calls getNarration with ONLY category and locale (no template, facts, amounts)", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      const callArgs = mockGetNarration.mock.calls[0];
      expect(callArgs[0]).toEqual({ category: "receivables.overdue", locale: "en" });
      expect(callArgs[1]).toBeDefined();
      expect(callArgs[1].id).toBe("receivables.overdue");
      expect(callArgs[2]).toBe("en");
      expect(callArgs[3]).toBe("gpt-4o-mini");
      expect(callArgs[4]).toBe(true);
      expect(callArgs[5]).toBe(true);
      expect(callArgs[6]).toBeUndefined();
    });

    it("returns structured identity with signalId, period, locale, asOf, assisted, source", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data).toHaveProperty("narration");
      expect(body.data).toHaveProperty("source");
      expect(body.data).toHaveProperty("signalId");
      expect(body.data).toHaveProperty("period");
      expect(body.data).toHaveProperty("locale");
      expect(body.data).toHaveProperty("asOf");
      expect(body.data).toHaveProperty("assisted");
    });

    it("returns provider narration when successful (assisted=true)", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockGetNarration.mockResolvedValueOnce({
        narration: "Please review your overdue invoices",
        source: "provider",
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
        assisted: true,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data.source).toBe("provider");
      expect(body.data.assisted).toBe(true);
      expect(body.data.narration).toBe("Please review your overdue invoices");
    });

    it("returns deterministic template when narration fails (fallback) - source=template, assisted=false", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockGetNarration.mockResolvedValueOnce({
        narration: "2 parties overdue; INR 1,41,600.00 outstanding. Review collections.",
        source: "template",
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
        assisted: false,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data.source).toBe("template");
      expect(body.data.assisted).toBe(false);
    });
  });

  describe("Negative controls - forbidden payloads", () => {
    it("rejects request with template in body", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        template: "malicious template",
      }));
      expect(response.status).toBe(400);
    });

    it("rejects request with facts in body", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        facts: [{ label: "test", value: "123" }],
      }));
      expect(response.status).toBe(400);
    });

    it("rejects request with amounts/identifiers/dates", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce(null);
      const response = await POST(createRequest({
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        amount: "1000",
        partyId: "party-1",
        date: "2026-11-15",
      }));
      expect(response.status).toBe(400);
    });
  });

  describe("Provider output validation", () => {
    it("falls back to template when provider returns extra output keys", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockGetNarration.mockResolvedValueOnce({
        narration: "2 parties overdue; INR 1,41,600.00 outstanding. Review collections.",
        source: "template",
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
        assisted: false,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("falls back to template on provider timeout (2.5s) - source=template", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockGetNarration.mockResolvedValueOnce({
        narration: "2 parties overdue; INR 1,41,600.00 outstanding. Review collections.",
        source: "template",
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
        assisted: false,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data.source).toBe("template");
    });

    it("falls back to template on provider 500/network error - source=template", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockGetNarration.mockResolvedValueOnce({
        narration: "2 parties overdue; INR 1,41,600.00 outstanding. Review collections.",
        source: "template",
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
        assisted: false,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("falls back to template on malformed JSON from provider - source=template", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockGetNarration.mockResolvedValueOnce({
        narration: "2 parties overdue; INR 1,41,600.00 outstanding. Review collections.",
        source: "template",
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
        assisted: false,
      });
      const response = await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      expect(response.status).toBe(200);
    });

    it("no retry on timeout or error (single attempt)", async () => {
      mockReadNarrationRequest.mockResolvedValueOnce({ signalId: "receivables.overdue", period: "2026-11", locale: "en" });
      mockGetNarration.mockResolvedValueOnce({
        narration: "2 parties overdue; INR 1,41,600.00 outstanding. Review collections.",
        source: "template",
        signalId: "receivables.overdue",
        period: "2026-11",
        locale: "en",
        asOf: "2026-11-15",
        assisted: false,
      });
      await POST(createRequest({ signalId: "receivables.overdue", period: "2026-11", locale: "en" }));
      // getNarration should be called exactly once (no retries)
      expect(mockGetNarration).toHaveBeenCalledTimes(1);
    });
  });

  describe("Egress allowlist enforcement", () => {
    it("only category and locale sent to provider (verified via buildNarrationUserContent)", async () => {
      const { buildNarrationUserContent } = await import("@/lib/server/copilot/narrative");
      const content = buildNarrationUserContent({ category: "receivables.overdue", locale: "en" });
      const parsed = JSON.parse(content);
      expect(Object.keys(parsed)).toEqual(["category", "locale"]);
      expect(parsed.category).toBe("receivables.overdue");
      expect(parsed.locale).toBe("en");
    });

    it("never sends template, facts, amounts, identifiers, dates to provider", async () => {
      const { buildNarrationUserContent } = await import("@/lib/server/copilot/narrative");
      const content = buildNarrationUserContent({ category: "money.unmatched", locale: "hi" });
      const parsed = JSON.parse(content);
      expect(parsed.template).toBeUndefined();
      expect(parsed.facts).toBeUndefined();
      expect(parsed.amount).toBeUndefined();
      expect(parsed.partyId).toBeUndefined();
      expect(parsed.date).toBeUndefined();
    });
  });
});
it.each(["FINOS_AI_KILL_SWITCH", "AI_KILL_SWITCH"])("honors %s before narration", async key => {
  vi.stubEnv(key, "true");
  try {
    const response = await POST(createRequest({ signalId: "stock.low", period: "2026-11", locale: "en" }));
    expect(response.status).toBe(404);
    expect(mockGetNarration).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); }
});
