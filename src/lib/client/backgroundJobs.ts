"use client";

import { useEffect, useState } from "react";
import { postCommand } from "@/lib/commandClient";
import { readApiResponse } from "./apiResponse";
import { useStore } from "@/lib/store";

export type JobKind = "INVOICE_PDF" | "REMINDER" | "GST_SNAPSHOT";
export type JobStatus = "queued" | "running" | "completed" | "failed" | "dead";

export interface JobRecord {
  id: string;
  businessId: string;
  kind: JobKind;
  status: JobStatus;
  aggregateId?: string;
  attempts: number;
  maxAttempts: number;
  lastErrorCode?: string | null;
  artifactAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface QueueJobResponse {
  jobId: string;
  kind: JobKind;
  status: "queued";
  createdAt: string;
  invoiceId?: string;
  snapshotKind?: "GSTR1" | "GSTR3B";
  from?: string;
  to?: string;
  channel?: "WHATSAPP" | "SMS";
}

/** Validate wire response from GET /api/v1/jobs/:id, surfacing plain errors on malformed metadata. */
export function validateJobRecord(data: unknown): JobRecord {
  if (!data || typeof data !== "object") {
    throw new Error("Malformed job metadata: server response is not an object");
  }
  const raw = data as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id.trim()) {
    throw new Error("Malformed job metadata: missing job id");
  }
  if (typeof raw.kind !== "string" || !["INVOICE_PDF", "REMINDER", "GST_SNAPSHOT"].includes(raw.kind)) {
    throw new Error(`Malformed job metadata: invalid or missing job kind (${String(raw.kind)})`);
  }
  const validStatuses: JobStatus[] = ["queued", "running", "completed", "failed", "dead"];
  if (typeof raw.status !== "string" || !validStatuses.includes(raw.status as JobStatus)) {
    throw new Error(`Malformed job metadata: invalid or missing job status (${String(raw.status)})`);
  }
  if (typeof raw.businessId !== "string" || !raw.businessId.trim()) {
    throw new Error("Malformed job metadata: missing business id");
  }
  return {
    id: raw.id,
    businessId: raw.businessId,
    kind: raw.kind as JobKind,
    status: raw.status as JobStatus,
    aggregateId: typeof raw.aggregateId === "string" ? raw.aggregateId : undefined,
    attempts: typeof raw.attempts === "number" ? raw.attempts : 0,
    maxAttempts: typeof raw.maxAttempts === "number" ? raw.maxAttempts : 1,
    lastErrorCode: typeof raw.lastErrorCode === "string" ? raw.lastErrorCode : (raw.lastErrorCode === null ? null : undefined),
    artifactAvailable: Boolean(raw.artifactAvailable),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
}

const STORAGE_PREFIX = "finos_last_job:";

/** Safely persist the latest job ID per business and kind in sessionStorage. */
export function saveLastJobId(businessId: string, kind: JobKind, jobId: string): void {
  if (typeof window === "undefined" || !businessId || !jobId) return;
  try {
    window.sessionStorage.setItem(`${STORAGE_PREFIX}${businessId}:${kind}`, jobId);
  } catch {
    // sessionStorage may throw under quota exhaustion or restricted browser environments
  }
}

/** Retrieve the latest job ID for a business and kind. */
export function getLastJobId(businessId: string, kind: JobKind): string | null {
  if (typeof window === "undefined" || !businessId) return null;
  try {
    return window.sessionStorage.getItem(`${STORAGE_PREFIX}${businessId}:${kind}`);
  } catch {
    return null;
  }
}

/** Clear the latest job ID from sessionStorage. */
export function clearLastJobId(businessId: string, kind: JobKind): void {
  if (typeof window === "undefined" || !businessId) return;
  try {
    window.sessionStorage.removeItem(`${STORAGE_PREFIX}${businessId}:${kind}`);
  } catch {
    // Ignore storage clear errors
  }
}

/** Fetch job status by ID with abort support and plain error parsing. */
export async function fetchJobStatus(jobId: string, businessId: string, signal?: AbortSignal): Promise<JobRecord> {
  const response = await fetch(`/api/v1/jobs/${encodeURIComponent(jobId)}`, {
    cache: "no-store",
    credentials: "same-origin",
    headers: { "x-business-id": businessId },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
  });
  const { data } = await readApiResponse<unknown>(response);
  const record = validateJobRecord(data);
  if (record.businessId !== businessId) throw new Error("The returned job does not belong to this business.");
  return record;
}

/** Queue an invoice PDF background job via POST /api/v1/jobs (sales.draft). */
export async function queueInvoicePdfJob(invoiceId: string): Promise<QueueJobResponse> {
  return postCommand<QueueJobResponse>("/api/v1/jobs", {
    kind: "INVOICE_PDF",
    invoiceId,
  });
}

/** Queue a customer payment reminder job via POST /api/v1/jobs (collect.record). */
export async function queueReminderJob(
  invoiceId: string,
  channel: "WHATSAPP" | "SMS" = "WHATSAPP",
): Promise<QueueJobResponse> {
  return postCommand<QueueJobResponse>("/api/v1/jobs", {
    kind: "REMINDER",
    invoiceId,
    channel,
  });
}

/** Queue a GST snapshot background job via POST /api/v1/jobs (gst.prepare). */
export async function queueGstSnapshotJob(input: {
  snapshotKind: "GSTR1" | "GSTR3B";
  from: string;
  to: string;
}): Promise<QueueJobResponse> {
  return postCommand<QueueJobResponse>("/api/v1/jobs", {
    kind: "GST_SNAPSHOT",
    snapshotKind: input.snapshotKind,
    from: input.from,
    to: input.to,
  });
}

/** Build the authenticated artifact download URL for a completed background job. */
export function getJobArtifactUrl(jobId: string): string {
  return `/api/v1/jobs/${encodeURIComponent(jobId)}/artifact`;
}

/** User-facing responsible role explanation when an action is hidden or disabled. */
export function getResponsibleRoleText(permission: string): string {
  switch (permission) {
    case "sales.draft":
      return "An owner, accountant or staff member can prepare invoice PDFs.";
    case "sales.view":
      return "Ask the business owner for access to generated PDFs.";
    case "collect.record":
      return "An owner, accountant or staff member can queue reminders.";
    case "collect.view":
      return "Ask the business owner for access to reminder receipts.";
    case "gst.prepare":
      return "An owner or accountant can prepare GST workpapers.";
    case "gst.view":
      return "Ask the business owner for access to GST workpapers.";
    default:
      return `Requires ${permission} permission.`;
  }
}

interface SessionData {
  user?: { name: string; email: string };
  role?: string;
  permissions?: string[];
  business?: { id: string };
}

/**
 * Hook to access current user session and permissions matching Topbar pattern.
 * Fails closed while loading or on error: hasPermission returns false.
 */
export function useSessionPermissions(): {
  role: string | null;
  permissions: string[];
  loading: boolean;
  error: string | null;
  hasPermission: (permission: string) => boolean;
} {
  const businessId = useStore(state => state.business.id);
  const [session, setSession] = useState<{ businessId: string; data: SessionData | null; error: string | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/session", {
      cache: "no-store", credentials: "same-origin", headers: { "x-business-id": businessId },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    }).then(response => readApiResponse<SessionData>(response)).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (data.business?.id !== businessId || !Array.isArray(data.permissions) || !data.permissions.every(value => typeof value === "string")) {
        throw new Error("Permissions could not be verified for this business.");
      }
      setSession({ businessId, data, error: null });
    }).catch(() => {
      if (!controller.signal.aborted) setSession({ businessId, data: null, error: "Permissions could not be loaded." });
    });
    return () => controller.abort();
  }, [businessId]);

  // A tenant change denies actions immediately, before the effect refetches.
  const current = session?.businessId === businessId ? session : null;
  const permissions = current?.data?.permissions ?? [];
  return { role: current?.data?.role ?? null, permissions, loading: !current,
    error: current?.error ?? null, hasPermission: permission => permissions.includes(permission) };
}
