import { afterEach, describe, expect, it, vi } from "vitest";
import { applicationJobHandler, verifyWorkerAccess } from "../../apps/worker/src/httpHandler";
import type { OutboxMessage } from "@finos/domain";

const message: OutboxMessage = { id: "job/one", businessId: "business-one", aggregateType: "invoice", aggregateId: "one", eventType: "worker.invoice.pdf", payload: { url: "https://untrusted.test", claimToken: "untrusted" }, createdAt: "2026-11-12T00:00:00Z" };
const context = () => ({ signal: new AbortController().signal, claimToken: "trusted-claim", idempotencyKey: "stable-effect-key" });
afterEach(() => vi.unstubAllGlobals());
describe("worker application executor", () => {
  it("preflights service authorization without a mutation request", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ data: { ready: true, businessId: "business-one" } }));
    vi.stubGlobal("fetch", request);
    const options = { baseUrl: "https://finos.test", apiKey: "synthetic", businessId: "business-one" };
    await expect(verifyWorkerAccess(options)).rejects.toThrow("no jobs were claimed");
    await expect(verifyWorkerAccess(options)).resolves.toBeUndefined();
    expect(String(request.mock.calls[0][0])).toBe("https://finos.test/api/v1/jobs/worker");
    expect(request.mock.calls[0][1].body).toBeUndefined();
  });
  it("sends only trusted context and refuses redirects with API credentials", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ data: { jobId: message.id, status: "completed" } })); vi.stubGlobal("fetch", request);
    await applicationJobHandler({ baseUrl: "https://finos.test", apiKey: "synthetic-test-key" })(message, context());
    const [url, options] = request.mock.calls[0]!;
    expect(String(url)).toBe("https://finos.test/api/v1/jobs/job%2Fone/execute");
    expect(options.redirect).toBe("error");
    expect(JSON.parse(options.body)).toEqual({ claimToken: "trusted-claim" });
    expect(options.headers["x-business-id"]).toBe(message.businessId);
    expect(options.headers["idempotency-key"]).toBe("stable-effect-key");
  });
  it.each([Response.json({ data: { jobId: "another-job", status: "completed" } }), new Response("<html>Login</html>"), Response.json({ data: { jobId: message.id, status: "queued" } })])("rejects an unconfirmed success response", async response => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(applicationJobHandler({ baseUrl: "https://finos.test", apiKey: "test-key" })(message, context())).rejects.toThrow("did not confirm");
  });
  it("preserves safe recovery codes and refuses oversized executor responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: { code: "REMINDER_OUTCOME_UNKNOWN", message: "sensitive provider detail must not be logged" } }, { status: 409 })).mockResolvedValueOnce(new Response("x".repeat(32769))));
    const handler = applicationJobHandler({ baseUrl: "https://finos.test", apiKey: "test-key" });
    await expect(handler(message, context())).rejects.toMatchObject({ code: "REMINDER_OUTCOME_UNKNOWN", message: "REMINDER_OUTCOME_UNKNOWN" });
    await expect(handler(message, context())).rejects.toMatchObject({ code: "EXECUTOR_RESPONSE_TOO_LARGE", retryable: false });
  });

  it("reports HTTP failure and propagates lease cancellation to fetch", async () => {
    const request = vi.fn().mockResolvedValue(new Response("Unavailable", { status: 503 })); vi.stubGlobal("fetch", request);
    const controller = new AbortController(); controller.abort();
    await expect(applicationJobHandler({ baseUrl: "http://127.0.0.1:3000", apiKey: "test-key" })(message, { ...context(), signal: controller.signal })).rejects.toThrow("503");
    expect(request.mock.calls[0]![1].signal.aborted).toBe(true);
  });
  it.each(["http://external.test", "https://user:password@finos.test", "https://finos.test/path", "https://finos.test?redirect=1"]) ("rejects unsafe executor origin %s", baseUrl => {
    expect(() => applicationJobHandler({ baseUrl, apiKey: "test-key" })).toThrow("HTTPS origin");
  });
});

it.each([
  [413, "ARTIFACT_TOO_LARGE", false],
  [409, "FENCED_OUT", true],
  [422, "PROVIDER_REJECTED", true],
  [422, "BAD_REQUEST", false],
  [409, "PROVIDER_UNKNOWN", false],
] as const)("classifies executor HTTP %i %s with retryable=%s", async (status, code, retryable) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code } }, { status })));
  await expect(applicationJobHandler({ baseUrl: "https://finos.test", apiKey: "test-key" })(message, context())).rejects.toMatchObject({ code, retryable });
});
