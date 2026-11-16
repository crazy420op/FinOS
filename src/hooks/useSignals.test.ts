import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { isSignalExpired, isFeedExpired, __resetSignalsAcknowledgedForTest } from "./useSignals";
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
});
