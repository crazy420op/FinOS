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

    it("denies when deployment kill switch is active via AI_KILL_SWITCH, FINOS_AI_KILL_SWITCH, or AI_BRIEFING=off", async () => {
      mockRequireAuth.mockResolvedValue({
        businessId: "biz-test",
        userId: "user-owner",
        role: "OWNER",
      });

      // 1. FINOS_AI_KILL_SWITCH
      process.env.FINOS_AI_KILL_SWITCH = "true";
      let res = await POST(createPostRequest({ name: "ai.card.viewed" }));
      expect(res.status).toBe(403);
      delete process.env.FINOS_AI_KILL_SWITCH;

      // 2. AI_KILL_SWITCH
      process.env.AI_KILL_SWITCH = "true";
      res = await POST(createPostRequest({ name: "ai.card.viewed" }));
      expect(res.status).toBe(403);
      delete process.env.AI_KILL_SWITCH;

      // 3. AI_BRIEFING=off
      process.env.AI_BRIEFING = "off";
      res = await POST(createPostRequest({ name: "ai.card.viewed" }));
      expect(res.status).toBe(403);
      const postJson = await res.json();
      expect(postJson.error.code).toBe("KILL_SWITCH_ACTIVE");

      const getRes = await GET(createGetRequest());
      expect(getRes.status).toBe(403);
      const getJson = await getRes.json();
      expect(getJson.error.code).toBe("KILL_SWITCH_ACTIVE");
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

    it("rejects chunked stream with no Content-Length header exceeding 4096 bytes with 413", async () => {
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-test",
        userId: "user-owner",
        role: "OWNER",
      });

      // Stream with chunks exceeding 4096 bytes total without Content-Length
      const chunk1 = new TextEncoder().encode("a".repeat(2500));
      const chunk2 = new TextEncoder().encode("b".repeat(2500));
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(chunk1);
          controller.enqueue(chunk2);
          controller.close();
        },
      });

      const request = new Request("http://localhost/api/v1/ai/events", {
        method: "POST",
        body: stream,
        duplex: "half",
        headers: { "content-type": "application/json" }, // No content-length
      } as RequestInit);

      const res = await POST(request);
      expect(res.status).toBe(413);
      const json = await res.json();
      expect(json.error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("returns 429 when rate limit is exceeded", async () => {
      mockRequireAuth.mockResolvedValue({
        businessId: "biz-test",
        userId: "user-owner",
        role: "OWNER",
      });

      // Exhaust 120 events in 1-minute window
      const validEvent = { name: "ai.card.viewed", category: "receivables.overdue" };
      for (let i = 0; i < 120; i++) {
        const res = await POST(createPostRequest(validEvent));
        expect(res.status).toBe(200);
      }

      // 121st event must be rejected with 429
      const overflowRes = await POST(createPostRequest(validEvent));
      expect(overflowRes.status).toBe(429);
      const json = await overflowRes.json();
      expect(json.error.code).toBe("RATE_LIMITED");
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
    it("explicitly denies SUPPORT role on GET with 403", async () => {
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-test",
        userId: "user-support",
        role: "SUPPORT",
      });

      const res = await GET(createGetRequest());
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      expect(json.error.message).toContain("Support role cannot view telemetry");
    });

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

    it("denies ?scope=global to ALL HTTP callers (including OWNER and ADMIN) with 403", async () => {
      // Test for ACCOUNTANT
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-1",
        userId: "user-1",
        role: "ACCOUNTANT",
      });
      let res = await GET(createGetRequest("http://localhost/api/v1/ai/events?scope=global"));
      expect(res.status).toBe(403);
      let json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      expect(json.error.message).toContain("Global telemetry scope is not accessible via HTTP API");

      // Test for OWNER
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-1",
        userId: "user-owner",
        role: "OWNER",
      });
      res = await GET(createGetRequest("http://localhost/api/v1/ai/events?scope=global"));
      expect(res.status).toBe(403);
      json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      expect(json.error.message).toContain("Global telemetry scope is not accessible via HTTP API");

      // Test for ADMIN
      mockRequireAuth.mockResolvedValueOnce({
        businessId: "biz-1",
        userId: "user-admin",
        role: "ADMIN",
      });
      res = await GET(createGetRequest("http://localhost/api/v1/ai/events?scope=global"));
      expect(res.status).toBe(403);
      json = await res.json();
      expect(json.error.code).toBe("FORBIDDEN");
      expect(json.error.message).toContain("Global telemetry scope is not accessible via HTTP API");
    });
  });
});
