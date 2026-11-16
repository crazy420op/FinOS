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

export function useSignals() {
  const businessId = useStore((state) => state.business.id);
  const period = useStore((state) => state.selectedPeriod);
  const [state, setState] = useState<SignalState>("loading");
  const [feed, setFeed] = useState<SignalFeed | null>(null);
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    setState("loading");
    setFeed(null);

    const url = `/api/v1/ai/signals?period=${encodeURIComponent(period)}`;
    void fetch(url, {
      method: "GET",
      headers: { "x-business-id": businessId },
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: controller.signal,
    })
      .then(async (response) => {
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
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("unavailable");
      });

    return () => controller.abort();
  }, [businessId, period, attempt]);

  const signals = useMemo(() => {
    if (!feed) return [] as AttentionSignal[];
    return feed.signals;
  }, [feed]);

  const ackSnapshot = useMemo(() => new Set(acknowledged), [revision]);
  const visible = useMemo(
    () => signals.filter((signal) => !ackSnapshot.has(ackKey(businessId, period, signal))),
    [signals, businessId, period, ackSnapshot],
  );

  const acknowledge = useCallback(
    (signal: AttentionSignal) => {
      acknowledged.add(ackKey(businessId, period, signal));
      setRevision((value) => value + 1);
    },
    [businessId, period],
  );

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { state, feed, signals, visible, acknowledge, retry };
}
