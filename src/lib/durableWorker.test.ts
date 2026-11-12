import { afterEach, describe, expect, it, vi } from "vitest";
import { DurableWorker, DeliveryError, type DurableHandler } from "../../apps/worker/src/durableWorker";
import type { OutboxMessage } from "@finos/domain";

const message: OutboxMessage = { businessId: "business-one", id: "job-one", aggregateType: "invoice", aggregateId: "invoice-one", eventType: "worker.invoice.pdf", payload: {}, createdAt: "2026-11-12T00:00:00Z" };
function setup() {
  return {
    prepare: vi.fn().mockResolvedValue(1),
    claim: vi.fn().mockResolvedValueOnce({ message, token: "claim-one" }).mockResolvedValue(undefined),
    heartbeat: vi.fn().mockResolvedValue(true),
    complete: vi.fn().mockResolvedValue(true),
    fail: vi.fn().mockResolvedValue(true),
  };
}
afterEach(() => vi.useRealTimers());

describe("durable worker orchestration", () => {
  it("backs off successive attempts and stops configuration errors for operator recovery", async () => {
    const later = setup();
    later.claim.mockReset().mockResolvedValueOnce({ message, token: "claim", attempts: 4 }).mockResolvedValue(undefined);
    await new DurableWorker(later, async () => { throw new Error("temporary outage"); }).runOnce(message.businessId);
    expect(later.fail).toHaveBeenCalledWith(message.businessId, message.id, "claim", { errorCode: "HANDLER_FAILED", retryMs: 240000 });
    const blocked = setup();
    await new DurableWorker(blocked, async () => { throw new DeliveryError("PROVIDER_NOT_CONFIGURED", false); }).runOnce(message.businessId);
    expect(blocked.fail).toHaveBeenCalledWith(message.businessId, message.id, "claim-one", { errorCode: "PROVIDER_NOT_CONFIGURED", retryMs: 30000, permanent: true });
  });
  it("acknowledges only after the real handler completes", async () => {
    const store = setup();
    let finish!: () => void;
    const started = Promise.withResolvers<void>();
    const handler: DurableHandler = async () => { started.resolve(); await new Promise<void>(resolve => { finish = resolve; }); };
    const run = new DurableWorker(store, handler).runOnce(message.businessId);
    await started.promise;
    expect(store.complete).not.toHaveBeenCalled();
    finish();
    expect(await run).toEqual({ completed: 1, failed: 0, lost: 0 });
    expect(store.complete).toHaveBeenCalledWith(message.businessId, message.id, "claim-one");
  });

  it("persists retry failure instead of acknowledging a rejected effect", async () => {
    const store = setup();
    const result = await new DurableWorker(store, async () => { throw new Error("Provider failed"); }, { retryMs: 5000 }).runOnce(message.businessId);
    expect(result).toEqual({ completed: 0, failed: 1, lost: 0 });
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.fail).toHaveBeenCalledWith(message.businessId, message.id, "claim-one", { errorCode: "HANDLER_FAILED", retryMs: 5000 });
  });

  it("persists safe typed recovery codes without storing provider error messages", async () => {
    const store = setup();
    await new DurableWorker(store, async () => { throw new DeliveryError("REMINDER_OUTCOME_UNKNOWN"); }).runOnce(message.businessId);
    expect(store.fail).toHaveBeenCalledWith(message.businessId, message.id, "claim-one", { errorCode: "REMINDER_OUTCOME_UNKNOWN", retryMs: 30000 });
  });

  it("renews leases while awaiting an effect and stops the timer afterward", async () => {
    vi.useFakeTimers();
    const store = setup();
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const run = new DurableWorker(store, async () => { started.resolve(); await gate.promise; }, { leaseMs: 3000 }).runOnce(message.businessId);
    await started.promise;
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.heartbeat).toHaveBeenCalledTimes(2);
    gate.resolve();
    expect((await run).completed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([false, new Error("Database disconnected")])("aborts cooperative effects on lease loss (%s) without acknowledging", async renewal => {
    vi.useFakeTimers();
    const store = setup();
    if (renewal instanceof Error) store.heartbeat.mockRejectedValue(renewal); else store.heartbeat.mockResolvedValue(renewal);
    const started = Promise.withResolvers<void>();
    let signal!: AbortSignal;
    const run = new DurableWorker(store, async (_message, context) => {
      signal = context.signal;
      started.resolve();
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    }, { leaseMs: 3000 }).runOnce(message.businessId);
    await started.promise;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await run).toEqual({ completed: 0, failed: 0, lost: 1 });
    expect(signal.aborted).toBe(true);
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.fail).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps effect keys stable across restart/retry but separates businesses", async () => {
    const handler = vi.fn<DurableHandler>().mockResolvedValue(undefined);
    await new DurableWorker(setup(), handler).runOnce(message.businessId);
    const retry = setup();
    retry.claim.mockReset().mockResolvedValueOnce({ message, token: "new-claim-token" }).mockResolvedValue(undefined);
    await new DurableWorker(retry, handler).runOnce(message.businessId);
    const other = setup();
    other.claim.mockReset().mockResolvedValueOnce({ message: { ...message, businessId: "business-two" }, token: "other-claim" }).mockResolvedValue(undefined);
    await new DurableWorker(other, handler).runOnce("business-two");
    const contexts = handler.mock.calls.map(call => call[1]);
    expect(contexts[0]!.idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
    expect(contexts[1]!.idempotencyKey).toBe(contexts[0]!.idempotencyKey);
    expect(contexts[1]!.claimToken).not.toBe(contexts[0]!.claimToken);
    expect(contexts[2]!.idempotencyKey).not.toBe(contexts[0]!.idempotencyKey);
  });

  it("reports stale completion as lost and propagates unknown storage outcomes", async () => {
    const stale = setup(); stale.complete.mockResolvedValue(false);
    expect(await new DurableWorker(stale, async () => {}).runOnce(message.businessId)).toEqual({ completed: 0, failed: 0, lost: 1 });
    const unavailable = setup(); unavailable.complete.mockRejectedValue(new Error("Connection lost"));
    await expect(new DurableWorker(unavailable, async () => {}).runOnce(message.businessId)).rejects.toThrow("Connection lost");
  });

  it("bounds one drain even when more work is available", async () => {
    const store = setup(); store.claim.mockReset().mockResolvedValue({ message, token: "claim" });
    expect((await new DurableWorker(store, async () => {}, { batchSize: 2 }).runOnce(message.businessId)).completed).toBe(2);
    expect(store.prepare).toHaveBeenCalledWith(message.businessId, 2);
    expect(store.claim).toHaveBeenCalledTimes(2);
  });

  it("rejects a cross-business store result before running any effect", async () => {
    const handler = vi.fn<DurableHandler>().mockResolvedValue(undefined);
    await expect(new DurableWorker(setup(), handler).runOnce("another-business")).rejects.toThrow("another business");
    expect(handler).not.toHaveBeenCalled();
  });
});
