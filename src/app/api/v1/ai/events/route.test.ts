import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetAiTelemetryForTest } from "@/lib/server/ai/telemetry";

const mockRequireAuth = vi.hoisted(() => vi.fn());

vi.mock("../../_lib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../_lib")>();
  return {
    ...actual,
    requireAuth: mockRequireAuth,
  };
});

const { POST, GET } = await import("./route");

describe("AI Telemetry API Route (/api/v1/ai/events)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.FINOS_AI_KILL_SWITCH;
    delete process.env.AI_KILL_SWITCH;
    __resetAiTelemetryForTest();
  });

  const createPostRequest = (body: unknown, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/v1/ai/events", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", ...headers },
    });

  const createGetRequest = (url = "http://localhost/api/v1/ai/events") =>
    new Request(url, { method: "GET" });

  describe("POST /api/v1/ai/events", () => {
    it("enforces authentication with mutation: true (CSRF)", async () => {
      mockRequireAuth.mockRejectedValueOnce(new Error("Unauthorized"));
      const res = await POST(createPostRequest({ name: "ai.card.viewed" }));
      expect(mockRequireAuth).toHaveBeenCalledWith(
        expect.anything(),
        "reports.view",
        { mutation: true },
      );
      expect(res.status).toBe(500);
    });

    it("explicitly denies SUPPORT role", async () => {
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-test",
        userId: "user-support",
        role: "SUPPORT",
      });

      const res = await POST(createPostRequest({ name: "ai.card.viewed" }));
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      expect(json.error.message).toContain("Support role cannot submit telemetry");
    });

    it("denies when deployment kill switch is active", async () => {
      process.env.FINOS_AI_KILL_SWITCH = "true";
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-test",
        userId: "user-owner",
        role: "OWNER",
      });

      const res = await POST(createPostRequest({ name: "ai.card.viewed" }));
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("KILL_SWITCH_ACTIVE");
    });

    it("rejects oversized payloads with 413", async () => {
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-test",
        userId: "user-owner",
        role: "OWNER",
      });

      const hugePayload = "x".repeat(5000);
      const res = await POST(createPostRequest(hugePayload));
      expect(res.status).toBe(413);
      const json = await res.json();
      expect(json.error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("rejects invalid telemetry events with 400", async () => {
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-test",
        userId: "user-owner",
        role: "OWNER",
      });

      // PII or prompt injected
      const res = await POST(
        createPostRequest({
          name: "ai.card.viewed",
          prompt: "What is my bank balance?",
        }),
      );
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.code).toBe("INVALID_TELEMETRY");
      expect(json.error.message).toContain("Disallowed telemetry field: prompt");
    });

    it("records valid enum-only events and returns count", async () => {
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-test",
        userId: "user-owner",
        role: "OWNER",
      });

      const validEvents = [
        { name: "ai.card.viewed", category: "receivables.overdue", locale: "en" },
        { name: "ai.card.action_clicked", category: "receivables.overdue" },
      ];

      const res = await POST(createPostRequest(validEvents));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.recorded).toBe(2);
    });
  });

  describe("GET /api/v1/ai/events", () => {
    it("returns tenant-isolated counters for standard role", async () => {
      mockRequireAuth.mockResolvedValue({
        businessId: "biz-1",
        userId: "user-1",
        role: "ACCOUNTANT",
      });

      // Seed an event for biz-1
      await POST(
        createPostRequest({ name: "ai.card.viewed", category: "money.unmatched", locale: "hi" }),
      );

      // GET for biz-1
      const res = await GET(createGetRequest());
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.scope).toBe("tenant");
      expect(json.data.counters["ai.card.viewed|money.unmatched|hi||"]).toBe(1);
    });

    it("denies ?scope=global to non-admin/owner roles with 403", async () => {
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-1",
        userId: "user-1",
        role: "ACCOUNTANT",
      });

      const res = await GET(createGetRequest("http://localhost/api/v1/ai/events?scope=global"));
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      expect(json.error.message).toContain("Global telemetry counters require Admin or Owner");
    });

    it("allows ?scope=global to ADMIN/OWNER and returns aggregate counters without tenant IDs", async () => {
      // Record for biz-1
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-1",
        userId: "user-1",
        role: "OWNER",
      });
      await POST(
        createPostRequest({ name: "ai.narration.served", category: "stock.low", locale: "en", source: "provider" }),
      );

      // Record for biz-2
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-2",
        userId: "user-2",
        role: "OWNER",
      });
      await POST(
        createPostRequest({ name: "ai.narration.served", category: "stock.low", locale: "en", source: "provider" }),
      );

      // Global query by ADMIN
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-platform",
        userId: "admin-platform",
        role: "ADMIN",
      });
      const res = await GET(createGetRequest("http://localhost/api/v1/ai/events?scope=global"));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.scope).toBe("global");
      expect(json.data.counters["ai.narration.served|stock.low|en|provider|"]).toBe(2);

      // STRICT PRIVACY CHECK: Global counter JSON must not contain tenant IDs
      const raw = JSON.stringify(json.data);
      expect(raw).not.toContain("biz-1");
      expect(raw).not.toContain("biz-2");
      expect(raw).not.toContain("biz-platform");
    });
  });
});
