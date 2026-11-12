import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryStore } from "@finos/domain";
import { Worker } from "../../apps/worker/src/worker";
import { dispatch, register } from "../../apps/worker/src/jobs";

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

function setup(eventType: string) {
  const store = new MemoryStore();
  store.appendOutbox({ id: eventType, businessId: "worker-test", aggregateType: "journal", aggregateId: "journal-1", eventType, payload: {}, createdAt: "2026-11-01T00:00:00Z" });
  return new Worker(store, 0);
}

describe("outbox worker acknowledgements", () => {
  it.each([0, 30_000])("does not dispatch active work after its %ims lease expires", async (leaseMs) => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    let complete!: () => void;
    const pending = new Promise<void>(resolve => { complete = resolve; });
    const handler = vi.fn(() => pending);
    register("test.overlap", handler);
    const store = new MemoryStore();
    store.appendOutbox({ id: "overlap", businessId: "worker-test", aggregateType: "test", aggregateId: "one", eventType: "test.overlap", payload: {}, createdAt: "2026-11-01T00:00:00Z" });
    const worker = new Worker(store, leaseMs);
    const first = worker.runOnce("worker-test");
    // An expired lease must not allow this process to invoke its still-running handler again.
    vi.advanceTimersByTime(leaseMs + 1);
    const second = worker.runOnce("worker-test");
    complete();
    expect(await first).toBe(1);
    expect(await second).toBe(0);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("waits for an asynchronous handler before acknowledging success", async () => {
    let complete!: () => void;
    register("test.deferred", () => new Promise<void>(resolve => { complete = resolve; }));
    const worker = setup("test.deferred");
    const running = worker.runOnce("worker-test");
    try { expect(running).toBeInstanceOf(Promise); }
    finally { complete(); }
    expect(await running).toBe(1);
    expect(await worker.runOnce("worker-test")).toBe(0);
  });

  it("catches rejected asynchronous handlers and stops retrying after five attempts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = Promise.reject(new Error("Provider failed"));
    void failure.catch(() => {});
    const handler = vi.fn(() => failure);
    register("test.rejected", handler);
    const worker = setup("test.rejected");
    for (let attempt = 0; attempt < 6; attempt++) expect(await worker.runOnce("worker-test")).toBe(0);
    expect(handler).toHaveBeenCalledTimes(5);
  });

  it("stops retrying synchronous failures after five attempts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = vi.fn(() => { throw new Error("Permanent failure"); });
    register("test.dead-letter", handler);
    const worker = setup("test.dead-letter");
    for (let attempt = 0; attempt < 6; attempt++) await worker.runOnce("worker-test");
    expect(handler).toHaveBeenCalledTimes(5);
  });
});


describe("worker delivery boundaries", () => {
  it("rejects an unknown event instead of acknowledging discarded work", () => {
    expect(() => dispatch({ id: "unknown", businessId: "worker-test", aggregateType: "test", aggregateId: "one", eventType: "test.unregistered", payload: {}, createdAt: "2026-11-01T00:00:00Z" })).toThrow("No handler registered");
  });

  it("isolates delivery state when two businesses use the same message ID", async () => {
    const store = new MemoryStore();
    const handler = vi.fn();
    register("test.tenant", handler);
    for (const businessId of ["business-one", "business-two"]) store.appendOutbox({ id: "shared-id", businessId, aggregateType: "test", aggregateId: "same", eventType: "test.tenant", payload: {}, createdAt: "2026-11-01T00:00:00Z" });
    const worker = new Worker(store);
    expect(await worker.runOnce("business-one")).toBe(1);
    expect(await worker.runOnce("business-two")).toBe(1);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("keeps unknown work retryable when its handler is registered later", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const worker = setup("test.late-handler");
    expect(await worker.runOnce("worker-test")).toBe(0);
    const handler = vi.fn();
    register("test.late-handler", handler);
    expect(await worker.runOnce("worker-test")).toBe(1);
    expect(await worker.runOnce("worker-test")).toBe(0);
    expect(handler).toHaveBeenCalledOnce();
  });

  it("rechecks a later message's retry lease after an overlapping drain fails it", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    let complete!: () => void;
    register("test.lease.first", () => new Promise<void>(resolve => { complete = resolve; }));
    const failing = vi.fn(() => { throw new Error("Unavailable"); });
    register("test.lease.second", failing);
    const store = new MemoryStore();
    for (const eventType of ["test.lease.first", "test.lease.second"]) store.appendOutbox({ id: eventType, businessId: "worker-test", aggregateType: "test", aggregateId: eventType, eventType, payload: {}, createdAt: "2026-11-01T00:00:00Z" });
    const worker = new Worker(store, 10_000);
    const first = worker.runOnce("worker-test");
    expect(await worker.runOnce("worker-test")).toBe(0);
    complete();
    expect(await first).toBe(1);
    expect(failing).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    await worker.runOnce("worker-test");
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("starts a retry lease when the message is dispatched, after earlier slow work", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    vi.spyOn(console, "error").mockImplementation(() => {});
    register("test.clock.first", () => { vi.setSystemTime(50_000); });
    const failing = vi.fn(() => { throw new Error("Unavailable"); });
    register("test.clock.second", failing);
    const store = new MemoryStore();
    for (const eventType of ["test.clock.first", "test.clock.second"]) store.appendOutbox({ id: eventType, businessId: "worker-test", aggregateType: "test", aggregateId: eventType, eventType, payload: {}, createdAt: "2026-11-01T00:00:00Z" });
    const worker = new Worker(store, 10_000);
    await worker.runOnce("worker-test");
    await worker.runOnce("worker-test");
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it("refuses direct demonstration worker construction in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => new Worker(new MemoryStore())).toThrow("demonstration worker");
  });

  it("refuses to run the demonstration entrypoint in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await expect(import("../../apps/worker/src/index")).rejects.toThrow("demonstration worker");
  });
});
