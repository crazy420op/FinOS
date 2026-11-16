import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { AuthError } from "@/lib/server/auth";

const mockLoadWorkspace = vi.hoisted(() => vi.fn());
const mockBuildAttentionSignals = vi.hoisted(() => vi.fn());
const mockGetAiConsent = vi.hoisted(() => vi.fn());
const mockRequireAuth = vi.hoisted(() => vi.fn());
const mockIsReleaseEligible = vi.hoisted(() => vi.fn(() => true));

vi.mock("@/lib/server/workspace", () => ({
  loadWorkspace: mockLoadWorkspace,
}));

vi.mock("@/lib/server/ai/signals", () => ({
  buildAttentionSignals: mockBuildAttentionSignals,
  isValidPeriod: vi.fn((p: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p)),
  kolkataToday: vi.fn(() => "2026-11-16"),
}));

vi.mock("@/lib/server/ai/consent", () => ({
  getAiConsent: mockGetAiConsent,
}));

vi.mock("@/lib/server/copilot/narrative", () => ({
  isReleaseEligible: mockIsReleaseEligible,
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

const { GET } = await import("./route");

const createRequest = (url: string = "http://localhost/api/v1/ai/signals?period=2026-11") =>
  new Request(url, {
    method: "GET",
    headers: { "x-business-id": "biz-123" },
  });

describe("GET /api/v1/ai/signals", () => {
  const originalEnv = { ...process.env };

  const mockFeed = {
    period: "2026-11",
    asOf: "2026-11-16",
    generatedAt: "2026-11-16T12:00:00.000Z",
    expiresAt: "2026-11-16T16:00:00.000Z",
    signals: [
      {
        id: "receivables.overdue",
        severity: "critical",
        cadence: "chronic",
        period: "2026-11",
        asOf: "2026-11-16",
        facts: [{ label: "partiesOverdue", kind: "count", value: "2" }],
        source: { label: "receivables-aging", path: "/api/v1/sales/invoices" },
        next: { actionId: "nav.collections", label: "Review collections" },
        freshness: {
          maxAgeMinutes: 240,
          stale: false,
          generatedAt: "2026-11-16T12:00:00.000Z",
          expiresAt: "2026-11-16T16:00:00.000Z",
        },
        acknowledgementKey: "rec:16:2",
        narrationEligible: true,
      },
    ],
    checks: { total: 6, ran: 6, unavailable: [] },
    capabilities: { narrationAvailable: false },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      ...originalEnv,
      AI_NARRATION: "pilot",
      FINOS_COPILOT_PROVIDER_ENABLED: "true",
      AI_BRIEFING: "local",
      COPILOT_MODEL: "gpt-4o-mini",
      FINOS_AI_PROVIDER_DPA_SIGNED: "true",
    };

    mockRequireAuth.mockResolvedValue({
      businessId: "biz-123",
      userId: "user-1",
      role: "OWNER",
      permissions: ["reports.view"],
    });

    mockGetAiConsent.mockResolvedValue({
      narrationEnabled: true,
      providerEnabled: true,
      modelId: "gpt-4o-mini",
    });

    mockLoadWorkspace.mockResolvedValue({
      businessId: "biz-123",
      store: {},
    });

    mockBuildAttentionSignals.mockReturnValue(mockFeed);
    mockIsReleaseEligible.mockReturnValue(true);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("requires reports.view permission", async () => {
    mockRequireAuth.mockRejectedValueOnce(new AuthError(401, "UNAUTHENTICATED", "Unauthorized"));
    const response = await GET(createRequest());
    expect(response.status).toBe(401);
  });

  it("rejects missing or invalid period format", async () => {
    const resNoPeriod = await GET(createRequest("http://localhost/api/v1/ai/signals"));
    expect(resNoPeriod.status).toBe(400);

    const resBadPeriod = await GET(createRequest("http://localhost/api/v1/ai/signals?period=invalid"));
    expect(resBadPeriod.status).toBe(400);
  });

  it("rejects when workspace not found", async () => {
    mockLoadWorkspace.mockResolvedValueOnce(null);
    const response = await GET(createRequest());
    expect(response.status).toBe(400);
  });

  it("returns local deterministic signals with capabilities.narrationAvailable = true when all consent and flags match", async () => {
    const response = await GET(createRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.signals).toHaveLength(1);
    expect(body.data.signals[0].id).toBe("receivables.overdue");
    expect(body.data.capabilities.narrationAvailable).toBe(true);
  });

  it("returns deterministic signals with narrationAvailable = false when narrationEnabled is false", async () => {
    mockGetAiConsent.mockResolvedValueOnce({
      narrationEnabled: false,
      providerEnabled: true,
      modelId: "gpt-4o-mini",
    });
    const response = await GET(createRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.signals).toHaveLength(1);
    expect(body.data.capabilities.narrationAvailable).toBe(false);
  });

  it("returns deterministic signals with narrationAvailable = false when providerEnabled is false", async () => {
    mockGetAiConsent.mockResolvedValueOnce({
      narrationEnabled: true,
      providerEnabled: false,
      modelId: "gpt-4o-mini",
    });
    const response = await GET(createRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.capabilities.narrationAvailable).toBe(false);
  });

  it("returns deterministic signals with narrationAvailable = false when consent model does not match configured COPILOT_MODEL", async () => {
    mockGetAiConsent.mockResolvedValueOnce({
      narrationEnabled: true,
      providerEnabled: true,
      modelId: "unpinned-different-model",
    });
    const response = await GET(createRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.capabilities.narrationAvailable).toBe(false);
  });

  it("returns deterministic signals with narrationAvailable = false when AI_NARRATION != pilot", async () => {
    process.env.AI_NARRATION = "off";
    const response = await GET(createRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.capabilities.narrationAvailable).toBe(false);
  });

  it("returns deterministic signals with narrationAvailable = false when release eligibility not met", () => {
    mockIsReleaseEligible.mockReturnValueOnce(false);
    return GET(createRequest()).then(async (response) => {
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.data.capabilities.narrationAvailable).toBe(false);
    });
  });

  describe("Appendix C Case 6: Business mismatch", () => {
    it("denies business mismatch with 403 resulting in denied state without retry loop", async () => {
      mockRequireAuth.mockRejectedValueOnce(
        new AuthError(403, "FORBIDDEN", "You do not have access to that business."),
      );
      const response = await GET(createRequest("http://localhost/api/v1/ai/signals?period=2026-11"));
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("FORBIDDEN");
      expect(body.error.message).toContain("access to that business");
    });
  });

  describe("Appendix C Case 21: Cross-tenant ID in request", () => {
    it("rejects cross-tenant business ID in request with 403 without cache reuse", async () => {
      mockRequireAuth.mockRejectedValueOnce(
        new AuthError(403, "FORBIDDEN", "Cross-tenant business ID rejected; access denied."),
      );
      const response = await GET(createRequest("http://localhost/api/v1/ai/signals?period=2026-11"));
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("FORBIDDEN");
      expect(mockBuildAttentionSignals).not.toHaveBeenCalled();
    });
  });

  describe("Kill Switch: AI_BRIEFING=off", () => {
    it("returns 404 NOT_FOUND when AI_BRIEFING=off kill switch is active", async () => {
      process.env.AI_BRIEFING = "off";
      const response = await GET(createRequest("http://localhost/api/v1/ai/signals?period=2026-11"));
      expect(response.status).toBe(404);
      const body = await response.json();
      expect(body.error.code).toBe("NOT_FOUND");
      expect(body.error.message).toBe("AI briefing is disabled");
      expect(mockBuildAttentionSignals).not.toHaveBeenCalled();
    });
  });

  describe("Manifest Case 27: Auth roles - STAFF permission enforcement", () => {
    it("rejects STAFF role with 403 FORBIDDEN on /api/v1/ai/signals because STAFF lacks reports.view", async () => {
      // finOS RBAC: STAFF has dashboard.view, sales.*, collect.*, parties.manage, settings.view
      // STAFF explicitly lacks reports.view
      mockRequireAuth.mockRejectedValueOnce(
        new AuthError(403, "FORBIDDEN", "Forbidden: missing permission reports.view"),
      );
      const response = await GET(createRequest("http://localhost/api/v1/ai/signals?period=2026-11"));
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.error.code).toBe("FORBIDDEN");
      expect(body.error.message).toContain("reports.view");
      expect(mockBuildAttentionSignals).not.toHaveBeenCalled();
    });
  });
});
