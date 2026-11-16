"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import type { AttentionSignal, SignalFeed } from "@/lib/ai/signals";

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
        if (!controller.signal.aborted) setState("denied");
        return;
      }
      if (!response.ok) {
        if (!controller.signal.aborted) setState("unavailable");
        return;
      }

      const body = (await response.json()) as { data?: SignalFeed };
      const data = body?.data;
      if (
        !data ||
        !Array.isArray(data.signals) ||
        !data.checks ||
        typeof data.checks.ran !== "number" ||
        typeof data.checks.total !== "number"
      ) {
        if (!controller.signal.aborted) setState("unavailable");
        return;
      }
      if (controller.signal.aborted) return;
      setFeed(data);
      setState("ready");
    } catch {
      if (!controller.signal.aborted) setState("unavailable");
    }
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