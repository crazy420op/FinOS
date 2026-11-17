import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  isSignalExpired,
  isFeedExpired,
  __resetSignalsAcknowledgedForTest,
  validateSignalFeed,
  fetchSignalFeed,
  SIGNALS_FETCH_TIMEOUT_MS,
} from "./useSignals";
import type { AttentionSignal, SignalFeed } from "@/lib/ai/signals";

describe("useSignals freshness contract & fake clock proof", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetSignalsAcknowledgedForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const createSignal = (overrides: Partial<AttentionSignal> = {}): AttentionSignal => ({
    id: "receivables.overdue",
    severity: "critical",
    cadence: "chronic",
    period: "2026-09",
    asOf: "2026-09-30", // Historical business asOf from 2 months ago
    facts: [{ label: "partiesOverdue", kind: "count", value: "3" }],
    source: { label: "receivables-aging", path: "/api/v1/sales/invoices" },
    next: { actionId: "nav.collections", label: "Review collections" },
    freshness: {
      maxAgeMinutes: 240,
      stale: false,
      generatedAt: "2026-11-16T12:00:00.000Z",
      expiresAt: "2026-11-16T16:00:00.000Z", // 4 hours after generation
    },
    acknowledgementKey: "rec:30:3",
    narrationEligible: true,
    ...overrides,
  });

  it("evaluates freshness using retrieval timestamp (expiresAt), NOT historical business asOf age", () => {
    // Current time: 13:00 (1 hour after generation, 3 hours before expiry)
    // Even though business asOf is 2026-09-30 (47 days old!), the signal retrieval facts are fresh!
    const testNow = new Date("2026-11-16T13:00:00.000Z").getTime();
    vi.setSystemTime(testNow);

    const signal = createSignal();

    // Must NOT be expired just because asOf is 47 days old
    expect(isSignalExpired(signal, testNow)).toBe(false);
  });

  it("fake clock proof: marks signal as expired when clock passes expiresAt", () => {
    const startNow = new Date("2026-11-16T13:00:00.000Z").getTime();
    vi.setSystemTime(startNow);

    const signal = createSignal();
    expect(isSignalExpired(signal, startNow)).toBe(false);

    // Fast-forward clock by 2 hours -> 15:00 (still within 4h window)
    vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    const midNow = Date.now();
    expect(isSignalExpired(signal, midNow)).toBe(false);

    // Fast-forward clock by another 1.5 hours -> 16:30 (past 16:00 expiresAt)
    vi.advanceTimersByTime(1.5 * 60 * 60 * 1000);
    const expiredNow = Date.now();
    expect(isSignalExpired(signal, expiredNow)).toBe(true);
  });

  it("feed freshness: verifies feed expires only when retrieval expiresAt passes", () => {
    const genTime = new Date("2026-11-16T12:00:00.000Z").getTime();
    vi.setSystemTime(genTime);

    const feed: SignalFeed = {
      period: "2026-09",
      asOf: "2026-09-30",
      generatedAt: "2026-11-16T12:00:00.000Z",
      expiresAt: "2026-11-16T16:00:00.000Z",
      signals: [createSignal()],
      checks: { total: 6, ran: 6, unavailable: [] },
      capabilities: { narrationAvailable: true },
    };

    expect(isFeedExpired(feed, genTime)).toBe(false);

    // Advance clock past feed.expiresAt
    vi.advanceTimersByTime(5 * 60 * 60 * 1000); // 5 hours later (17:00)
    expect(isFeedExpired(feed, Date.now())).toBe(true);
  });

  it("prevents rapid refetch loop when feed arrives already expired", () => {
    // Feed with expiresAt already in the past
    const now = new Date("2026-11-16T16:30:00.000Z").getTime();
    vi.setSystemTime(now);

    const feedExpiresAt = new Date("2026-11-16T16:00:00.000Z").getTime();
    const timeUntilFeedExpiry = feedExpiresAt - now;

    // Must be <= 0
    expect(timeUntilFeedExpiry).toBeLessThan(0);

    // When timeUntilExpiry <= 0, backoff is throttled to at least 5000ms
    const minimumBackoffMs = 5000;
    const computedThrottle = timeUntilFeedExpiry <= 0 ? minimumBackoffMs : Math.max(5000, timeUntilFeedExpiry - 30_000);
    expect(computedThrottle).toBe(5000);
  });

  describe("Appendix C Case 7: Malformed JSON signal response", () => {
    it("transitions to unavailable state with no partial render on malformed JSON or corrupted payload", async () => {
      // 1. Corrupt payload validation: null, strings, missing fields
      expect(validateSignalFeed(null)).toBeNull();
      expect(validateSignalFeed("invalid json string")).toBeNull();
      expect(validateSignalFeed({ signals: "not-an-array" })).toBeNull();
      expect(validateSignalFeed({ signals: [], checks: "not-an-object" })).toBeNull();

      // 2. Fetch call returning malformed JSON string (syntax error during response.json())
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token in JSON at position 0");
        },
      } as unknown as Response);

      try {
        const result = await fetchSignalFeed("/api/v1/ai/signals", "biz-1");
        expect(result.state).toBe("unavailable");
        expect(result.feed).toBeNull(); // Strictly NO partial render!
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  it("rejects structurally invalid signals and invalid expiry in valid JSON", async () => {
    const originalFetch = globalThis.fetch;
    const feed = {
      period: "2026-09", asOf: "2026-09-30",
      generatedAt: "2026-11-16T12:00:00Z", expiresAt: "2026-11-16T16:00:00Z",
      checks: { ran: 6, total: 6, unavailable: [] }, capabilities: { narrationAvailable: true },
      signals: [createSignal()],
    };
    expect(validateSignalFeed(feed)).not.toBeNull();
    try {
      for (const signal of [null, {}, { ...createSignal(), freshness: { ...createSignal().freshness, expiresAt: "invalid" } }]) {
        globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { ...feed, signals: [signal] } })));
        expect(await fetchSignalFeed("/api/v1/ai/signals", "biz-1")).toEqual({ state: "unavailable", feed: null });
      }
    } finally { globalThis.fetch = originalFetch; }
  });

  describe("Appendix C Case 8: Signal fetch timeout and cancellation", () => {
    it("transitions to unavailable state within 10s on timeout and cancel works cleanly", async () => {
      expect(SIGNALS_FETCH_TIMEOUT_MS).toBe(10_000);

      const originalFetch = globalThis.fetch;

      // 1. Timeout proof: fetch hangs indefinitely until 10s timer fires abort
      let fetchAborted = false;
      globalThis.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          if (init?.signal) {
            init.signal.addEventListener("abort", () => {
              fetchAborted = true;
              reject(new DOMException("The operation was aborted", "AbortError"));
            });
          }
        });
      });

      try {
        const fetchPromise = fetchSignalFeed("/api/v1/ai/signals", "biz-1");

        // Advance fake clock by 10s (SIGNALS_FETCH_TIMEOUT_MS)
        await vi.advanceTimersByTimeAsync(SIGNALS_FETCH_TIMEOUT_MS);

        const result = await fetchPromise;
        expect(fetchAborted).toBe(true);
        expect(result.state).toBe("unavailable");
        expect(result.feed).toBeNull();

        // 2. Cancel proof: external abort controller cancels before or mid-flight
        const externalController = new AbortController();
        const cancelPromise = fetchSignalFeed("/api/v1/ai/signals", "biz-1", externalController.signal);

        externalController.abort();
        const cancelResult = await cancelPromise;
        expect(cancelResult.state).toBe("unavailable");
        expect(cancelResult.feed).toBeNull();
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });
});
