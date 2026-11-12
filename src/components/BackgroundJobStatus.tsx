"use client";

import { useMemo } from "react";
import { Pill } from "@/components/fui";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  getJobArtifactUrl,
  getResponsibleRoleText,
  useSessionPermissions,
  type JobRecord,
  type JobStatus,
} from "@/lib/client/backgroundJobs";
import { formatDateTime } from "@/lib/money";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";

export interface BackgroundJobStatusProps {
  job: JobRecord | null;
  jobId?: string | null;
  isPolling?: boolean;
  timedOut?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  onDismiss?: () => void;
  className?: string;
}

const KIND_TITLE: Record<string, string> = {
  INVOICE_PDF: "Invoice PDF Preparation",
  REMINDER: "Payment Reminder Dispatch",
  GST_SNAPSHOT: "GST Month-End Snapshot",
};

export function BackgroundJobStatus({
  job,
  jobId,
  isPolling = false,
  timedOut = false,
  error = null,
  onRefresh,
  onDismiss,
  className = "",
}: BackgroundJobStatusProps) {
  const { hasPermission, loading: permissionsLoading } = useSessionPermissions();

  const activeId = job?.id ?? jobId;

  const viewPermission = useMemo(() => {
    if (!job) return null;
    switch (job.kind) {
      case "INVOICE_PDF":
        return "sales.view";
      case "REMINDER":
        return "collect.view";
      case "GST_SNAPSHOT":
        return "gst.view";
      default:
        return null;
    }
  }, [job]);

  const canViewArtifact = viewPermission ? hasPermission(viewPermission) : false;

  if (!activeId && !job) {
    return null;
  }

  const status: JobStatus = job?.status ?? "queued";
  const kindTitle = job ? KIND_TITLE[job.kind] ?? job.kind : "Background Job";

  const renderStatusPill = () => {
    if (timedOut) {
      return <Pill tone="warning">Polling paused (2m elapsed)</Pill>;
    }
    switch (status) {
      case "queued":
        return (
          <Pill tone="neutral">
            <Clock className="h-3 w-3" /> Queued
          </Pill>
        );
      case "running":
        return (
          <Pill tone="info">
            <Loader2 className="h-3 w-3 animate-spin" /> Running
          </Pill>
        );
      case "completed":
        return (
          <Pill tone="success">
            <CheckCircle2 className="h-3 w-3" /> Completed
          </Pill>
        );
      case "failed":
        return (
          <Pill tone="danger">
            <Clock className="h-3 w-3" /> Retry scheduled
          </Pill>
        );
      case "dead":
        return (
          <Pill tone="danger">
            <AlertCircle className="h-3 w-3" /> Needs attention
          </Pill>
        );
      default:
        return <Pill tone="neutral">{status}</Pill>;
    }
  };

  return (
    <Card className={`border-border bg-card/90 shadow-xs ${className}`}>
      <CardContent className="p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-foreground tracking-tight">
              {kindTitle}
            </span>
            {renderStatusPill()}
            {isPolling && !timedOut && (
              <span className="text-[11px] text-muted-foreground animate-pulse flex items-center gap-1">
                <Loader2 className="h-2.5 w-2.5 animate-spin" /> Polling…
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onRefresh && (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 min-w-11 px-2 text-xs text-muted-foreground hover:text-foreground sm:h-7 sm:min-w-0"
                onClick={onRefresh}
                title="Refresh job status"
                aria-label="Refresh job status"
              >
                <RefreshCw className="h-3 w-3" />
                <span className="hidden sm:inline ml-1">Refresh</span>
              </Button>
            )}
            {onDismiss && (
              <Button
                variant="ghost"
                size="sm"
                className="h-11 w-11 p-0 text-muted-foreground hover:text-foreground sm:h-7 sm:w-7"
                onClick={onDismiss}
                title="Dismiss status panel"
                aria-label="Dismiss job status"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="break-all font-mono text-[11px] text-foreground/80">
            ID: {activeId}
          </span>
          {job && (
            <span>
              Attempts: {job.attempts}/{job.maxAttempts}
            </span>
          )}
          {job?.createdAt && (
            <span>Created: {formatDateTime(job.createdAt)}</span>
          )}
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded p-1.5">
            {error}
          </p>
        )}

        {job?.lastErrorCode && (
          <p className="text-xs text-destructive font-mono">
            Error code: {job.lastErrorCode}
          </p>
        )}

        {timedOut && (
          <div className="rounded border border-warning/30 bg-warning/10 p-2 text-xs text-warning flex items-center justify-between gap-2">
            <span>
              Polling stopped after 2 minutes. The background worker may still be processing.
            </span>
            {onRefresh && (
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-xs border-warning/30 hover:bg-warning/20"
                onClick={onRefresh}
              >
                <RefreshCw className="h-3 w-3 mr-1" /> Check now
              </Button>
            )}
          </div>
        )}

        {/* Consumer disclaimer: honest disclosure of worker requirement */}
        <p className="text-[11px] text-muted-foreground">
          Processing requires the business’s background worker. Ask your administrator if this job stays queued.
        </p>

        {/* REMINDER-specific honest delivery notice: receipt status accepted != delivered */}
        {job?.kind === "REMINDER" && (
          <p className="text-[11px] text-muted-foreground border-l-2 border-border pl-2 italic">
            Artifact receipt reflects provider dispatch status (<code className="font-mono text-[10px]">accepted</code> or <code className="font-mono text-[10px]">skipped</code>). Provider acceptance does not imply delivery to customer handset.
          </p>
        )}

        {/* GST-specific honest notice */}
        {job?.kind === "GST_SNAPSHOT" && (
          <p className="text-[11px] text-muted-foreground border-l-2 border-border pl-2 italic">
            {status === "completed" ? "Prepared workpaper; not reviewed or filed." : "This job prepares a workpaper. Review and filing remain separate steps."}
          </p>
        )}

        {/* Artifact Action */}
        {job?.artifactAvailable && activeId && (
          <div className="pt-1 flex items-center gap-2">
            {permissionsLoading ? (
              <span className="text-xs text-muted-foreground">Checking permissions…</span>
            ) : canViewArtifact ? (
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1.5" asChild>
                <a
                  href={getJobArtifactUrl(activeId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                >
                  {job.kind === "INVOICE_PDF" ? (
                    <>
                      <Download className="h-3.5 w-3.5" /> Download generated PDF
                    </>
                  ) : job.kind === "REMINDER" ? (
                    <>
                      <FileText className="h-3.5 w-3.5" /> View dispatch receipt (JSON)
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" /> Download snapshot JSON
                    </>
                  )}
                </a>
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground italic">
                {viewPermission ? getResponsibleRoleText(viewPermission) : "Permission required to download artifact."}
              </span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
