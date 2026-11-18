"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { SIGNAL_IDS, type AttentionSignal, type SignalFeed } from "@/lib/ai/signals";

export type SignalState = "loading" | "ready" | "denied" | "unavailable";

// Session-local acknowledgements. A refresh or a new tab shows the finding
// again; nothing is written to the merchant's books. The key includes the
// business, period, signal and the server's value fingerprint so a changed
// amount surfaces even if the same card was acknowledged earlier.
const acknowledged = new Set<string>();

function ackKey(businessId: string, period: string, signal: AttentionSignal): string {
  return `${businessId}:${period}:${signal.id}:${signal.acknowledgementKey}`;
}

/** Check if a signal's facts have expired based on expiresAt timestamp (retrieval freshness, not historical business asOf). */
export function isSignalExpired(signal: AttentionSignal, nowMs: number = Date.now()): boolean {
  const expiresAt = new Date(signal.freshness.expiresAt).getTime();
  if (Number.isNaN(expiresAt)) return false;
  return nowMs >= expiresAt;
}

export const SIGNALS_FETCH_TIMEOUT_MS = 10_000;

/** Validate a raw API response as a valid SignalFeed. */
export function validateSignalFeed(data: unknown): SignalFeed | null {
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const timestamp = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));
  const text = (v: unknown) => typeof v === "string" && v.length > 0;
  const member = (v: unknown, values: readonly string[]) => typeof v === "string" && values.includes(v);
  if (!obj(data) || !Array.isArray(data.signals) || !obj(data.checks) ||
      !Number.isInteger(data.checks.ran) || !Number.isInteger(data.checks.total) ||
      !Array.isArray(data.checks.unavailable) || !data.checks.unavailable.every(id => member(id, SIGNAL_IDS)) ||
      !text(data.period) || !text(data.asOf) || !timestamp(data.generatedAt) || !timestamp(data.expiresAt) ||
      !obj(data.capabilities) || typeof data.capabilities.narrationAvailable !== "boolean") return null;
  for (const s of data.signals) {
    if (!obj(s) || !member(s.id, SIGNAL_IDS) || !member(s.severity, ["info", "attention", "critical"]) ||
        !member(s.cadence, ["event", "chronic"]) || !text(s.period) || !text(s.asOf) ||
        !Array.isArray(s.facts) || s.facts.length < 1 || s.facts.length > 4 ||
        !s.facts.every(f => obj(f) && text(f.label) && typeof f.value === "string" && member(f.kind, ["money", "count", "date", "state", "text"])) ||
        !obj(s.source) || !member(s.source.label, ["receivables-aging", "payables-aging", "reconciliation-exceptions", "gst-preparation", "stock-report", "periods"]) || !text(s.source.path) ||
        !obj(s.next) || !text(s.next.actionId) || !text(s.next.label) ||
        !obj(s.freshness) || typeof s.freshness.maxAgeMinutes !== "number" || !Number.isFinite(s.freshness.maxAgeMinutes) ||
        typeof s.freshness.stale !== "boolean" || !timestamp(s.freshness.generatedAt) || !timestamp(s.freshness.expiresAt) ||
        !text(s.acknowledgementKey) || (s.amountPaise !== undefined && (typeof s.amountPaise !== "string" || !/^-?\d+$/.test(s.amountPaise))) ||
        (s.narrationEligible !== undefined && typeof s.narrationEligible !== "boolean")) return null;
  }
  return data as unknown as SignalFeed;
}

/**
 * Fetch and validate attention signals with strict 10s timeout,
 * tenant isolation, cancellation support, and fail-closed error transitions.
 */
export async function fetchSignalFeed(
  url: string,
  businessId: string,
  externalSignal?: AbortSignal,
  timeoutMs: number = SIGNALS_FETCH_TIMEOUT_MS,
): Promise<{ state: SignalState; feed: SignalFeed | null }> {
  const controller = new AbortController();
  let timedOut = false;

  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutTimer);
      return { state: "unavailable", feed: null };
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { "x-business-id": businessId },
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: controller.signal,
    });

    if (response.status === 401 || response.status === 403 || response.status === 404) {
      return { state: "denied", feed: null };
    }
    if (!response.ok) {
      return { state: "unavailable", feed: null };
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      return { state: "unavailable", feed: null };
    }

    const data = validateSignalFeed((parsed as { data?: unknown })?.data);
    if (!data) {
      return { state: "unavailable", feed: null };
    }

    return { state: "ready", feed: data };
  } catch {
    return { state: "unavailable", feed: null };
  } finally {
    clearTimeout(timeoutTimer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

/** Check if the entire feed has expired. */
export function isFeedExpired(feed: SignalFeed, nowMs: number = Date.now()): boolean {
  const expiresAt = new Date(feed.expiresAt).getTime();
  if (Number.isNaN(expiresAt)) return false;
  return nowMs >= expiresAt;
}

/** Reset session acknowledgements (test only). */
export function __resetSignalsAcknowledgedForTest(): void {
  acknowledged.clear();
}

export function useSignals() {
  const businessId = useStore((state) => state.business.id);
  const period = useStore((state) => state.selectedPeriod);
  const [state, setState] = useState<SignalState>("loading");
  const [feed, setFeed] = useState<SignalFeed | null>(null);
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const abortRef = useRef<AbortController | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Fetch signals from the server
  const fetchSignals = useCallback(async () => {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    setState("loading");
    setFeed(null);

    const url = `/api/v1/ai/signals?period=${encodeURIComponent(period)}`;
    const result = await fetchSignalFeed(url, businessId, controller.signal);
    if (controller.signal.aborted) return;
    setFeed(result.feed);
    setState(result.state);
  }, [businessId, period]);

  // Initial fetch and refetch on period/business/attempt change
  useEffect(() => {
    fetchSignals();
    return () => {
      abortRef.current?.abort();
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [businessId, period, attempt, fetchSignals]);

  // Set up auto-refresh timer and expiry hide timer based on feed/signal expiry
  useEffect(() => {
    if (!feed) return;
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }

    const feedExpiresAt = new Date(feed.expiresAt).getTime();
    const now = Date.now();
    const timeUntilFeedExpiry = feedExpiresAt - now;

    // Earliest expiry among feed and individual signals
    const signalExpiries = feed.signals
      .map((s) => new Date(s.freshness.expiresAt).getTime())
      .filter((t) => !Number.isNaN(t));
    const earliestExpiry = Math.min(feedExpiresAt, ...signalExpiries);
    const timeUntilEarliestExpiry = earliestExpiry - now;

    // If already expired, immediately hide expired facts and schedule throttled refetch (avoid loop)
    if (timeUntilFeedExpiry <= 0 || timeUntilEarliestExpiry <= 0) {
      setNowMs(Date.now());
      // Minimum 5 second backoff to prevent tight refetch loop
      refreshTimerRef.current = setTimeout(() => {
        setAttempt((v) => v + 1);
      }, 5000);
      return;
    }

    // Schedule state update at earliest expiry to hide expired facts
    const expiryTimer = setTimeout(() => {
      setNowMs(Date.now());
    }, Math.max(100, timeUntilEarliestExpiry));

    // Schedule refetch slightly before feed expiry (max 30s early), minimum 5s
    const refreshDelay = Math.max(5000, timeUntilFeedExpiry - 30_000);
    const refreshTimer = setTimeout(() => {
      setAttempt((v) => v + 1);
    }, refreshDelay);

    refreshTimerRef.current = refreshTimer;

    return () => {
      clearTimeout(expiryTimer);
      clearTimeout(refreshTimer);
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [feed]);

  const signals = useMemo(() => {
    if (!feed) return [] as AttentionSignal[];
    return feed.signals;
  }, [feed]);

  const ackSnapshot = useMemo(() => new Set(acknowledged), [revision]);
  
  // Filter out expired signals and acknowledged signals based on retrieval freshness (not historical asOf)
  const visible = useMemo(
    () => signals.filter((signal) => !ackSnapshot.has(ackKey(businessId, period, signal)) && !isSignalExpired(signal, nowMs)),
    [signals, businessId, period, ackSnapshot, nowMs],
  );

  const acknowledge = useCallback(
    (signal: AttentionSignal) => {
      acknowledged.add(ackKey(businessId, period, signal));
      setRevision((value) => value + 1);
    },
    [businessId, period],
  );

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  // Capability flags from server
  const capabilities = useMemo(() => feed?.capabilities ?? { narrationAvailable: false }, [feed]);

  return { state, feed, signals, visible, acknowledge, retry, capabilities };
}