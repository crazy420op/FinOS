"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import {
  clearLastJobId,
  fetchJobStatus,
  getLastJobId,
  saveLastJobId,
  type JobKind,
  type JobRecord,
  type JobStatus,
} from "@/lib/client/backgroundJobs";

const POLL_INTERVAL_MS = 3000;
const MAX_POLL_DURATION_MS = 120000; // 2 minutes

export interface UseBackgroundJobOptions {
  kind: JobKind;
  onCompleted?: (job: JobRecord) => void;
  autoPollStored?: boolean;
}

export interface UseBackgroundJobReturn {
  job: JobRecord | null;
  jobId: string | null;
  status: JobStatus | null;
  isPolling: boolean;
  isQueuing: boolean;
  setIsQueuing: (queuing: boolean) => void;
  error: string | null;
  timedOut: boolean;
  startTracking: (newJobId: string) => void;
  manualRefresh: () => Promise<void>;
  dismiss: () => void;
}

/**
 * Hook for managing a background job's lifecycle with safe multi-tenant polling,
 * bounded duration (3s interval, max 2 min), abort-on-unmount/tenant change,
 * and safe optional sessionStorage caching.
 */
export function useBackgroundJob({
  kind,
  onCompleted,
  autoPollStored = true,
}: UseBackgroundJobOptions): UseBackgroundJobReturn {
  const businessId = useStore((s) => s.business.id);
  const [job, setJob] = useState<JobRecord | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [isQueuing, setIsQueuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);

  const businessIdRef = useRef(businessId);
  const onCompletedRef = useRef(onCompleted);

  useEffect(() => {
    businessIdRef.current = businessId;
  }, [businessId]);

  useEffect(() => {
    onCompletedRef.current = onCompleted;
  }, [onCompleted]);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const pollStartTimeRef = useRef<number>(0);
  const completedFiredRef = useRef<boolean>(false);
  const activeJobIdRef = useRef<string | null>(null);
  const generationRef = useRef(0);

  const cleanupPolling = useCallback(() => {
    generationRef.current++;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsPolling(false);
  }, []);

  const pollJob = useCallback(
    async (targetJobId: string, isManualResume = false) => {
      if (!targetJobId) return;

      if (isManualResume) {
        pollStartTimeRef.current = Date.now();
        setTimedOut(false);
      }

      cleanupPolling();
      const generation = generationRef.current;
      const tenant = useStore.getState().business.id;
      const current = () => generationRef.current === generation && useStore.getState().business.id === tenant;
      setIsPolling(true);
      activeJobIdRef.current = targetJobId;

      const tick = async () => {
        if (!current()) return;
        const tenantAtStart = businessIdRef.current;

        // Check if bounded 2-minute polling window has elapsed
        if (Date.now() - pollStartTimeRef.current >= MAX_POLL_DURATION_MS) {
          setIsPolling(false);
          setTimedOut(true);
          return;
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
          const record = await fetchJobStatus(targetJobId, tenant, controller.signal);

          // Tenant isolation check: discard if user switched business during fetch
          if (!current() || businessIdRef.current !== tenantAtStart) return;
          if (record.id !== targetJobId || record.kind !== kind) throw new Error("The returned job does not match this request.");

          setJob(record);
          setError(null);

          if (record.status === "completed") {
            setIsPolling(false);
            setTimedOut(false);
            if (!completedFiredRef.current) {
              completedFiredRef.current = true;
              onCompletedRef.current?.(record);
            }
            return;
          }

          if (record.status === "dead") {
            setIsPolling(false);
            setTimedOut(false);
            return;
          }

          // Continue bounded polling for queued or running jobs
          pollTimerRef.current = setTimeout(tick, POLL_INTERVAL_MS);
        } catch (err: unknown) {
          if (!current() || businessIdRef.current !== tenantAtStart) return;
          if (err instanceof DOMException && err.name === "AbortError") return;

          const msg = err instanceof Error ? err.message : "Unable to fetch job status";
          setError(msg);

          // If still within 2 minutes, retry on next interval
          if (Date.now() - pollStartTimeRef.current < MAX_POLL_DURATION_MS) {
            pollTimerRef.current = setTimeout(tick, POLL_INTERVAL_MS);
          } else {
            setIsPolling(false);
            setTimedOut(true);
          }
        }
      };

      await tick();
    },
    [cleanupPolling, kind],
  );

  // Initialize or re-bind when business/tenant changes
  useEffect(() => {
    cleanupPolling();
    setJob(null);
    setError(null);
    setTimedOut(false);
    completedFiredRef.current = false;
    activeJobIdRef.current = null;
    setIsQueuing(false);

    if (!businessId) {
      setJobId(null);
      return;
    }

    const storedJobId = getLastJobId(businessId, kind);
    setJobId(storedJobId);

    if (storedJobId && autoPollStored) {
      pollStartTimeRef.current = Date.now();
      void pollJob(storedJobId);
    }

    return () => {
      cleanupPolling();
    };
  }, [businessId, kind, autoPollStored, cleanupPolling, pollJob]);

  const startTracking = useCallback(
    (newJobId: string) => {
      if (!newJobId) return;
      if (useStore.getState().business.id !== businessId) return;
      cleanupPolling();
      setJobId(newJobId);
      setJob(null);
      setError(null);
      setTimedOut(false);
      completedFiredRef.current = false;
      pollStartTimeRef.current = Date.now();

      if (businessId) {
        saveLastJobId(businessId, kind, newJobId);
      }

      void pollJob(newJobId);
    },
    [businessId, kind, cleanupPolling, pollJob],
  );

  const manualRefresh = useCallback(async () => {
    const target = activeJobIdRef.current || jobId;
    if (!target) return;
    setError(null);
    await pollJob(target, true);
  }, [jobId, pollJob]);

  const dismiss = useCallback(() => {
    cleanupPolling();
    setJob(null);
    setJobId(null);
    setError(null);
    setTimedOut(false);
    activeJobIdRef.current = null;
    if (businessId) {
      clearLastJobId(businessId, kind);
    }
  }, [businessId, kind, cleanupPolling]);

  return {
    job,
    jobId,
    status: job?.status ?? null,
    isPolling,
    isQueuing,
    setIsQueuing,
    error,
    timedOut,
    startTracking,
    manualRefresh,
    dismiss,
  };
}
