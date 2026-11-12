"use client";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import type { InvoiceStatus, BillStatus, CollectionState } from "@/lib/types";

export function StatusBadge({
  status,
  className,
}: {
  status: InvoiceStatus | BillStatus | CollectionState | "verified" | "pending" | "failed" | "draft" | "posted" | "validated" | "unpaid" | "partial" | "paid" | "overdue";
  className?: string;
}) {
  const map: Record<string, { label: string; cls: string }> = {
    draft: { label: "Draft", cls: "bg-muted text-muted-foreground border-border" },
    validated: { label: "Validated", cls: "bg-info/10 text-info border-info/20" },
    posted: { label: "Posted", cls: "bg-success/10 text-success border-success/20" },
    verified: { label: "Verified", cls: "bg-success/10 text-success border-success/20" },
    pending: { label: "Pending", cls: "bg-warning/15 text-warning border-warning/30" },
    failed: { label: "Failed", cls: "bg-destructive/10 text-destructive border-destructive/20" },
    unpaid: { label: "Unpaid", cls: "bg-muted text-muted-foreground border-border" },
    partial: { label: "Partial", cls: "bg-warning/15 text-warning border-warning/30" },
    paid: { label: "Paid", cls: "bg-success/10 text-success border-success/20" },
    overdue: { label: "Overdue", cls: "bg-destructive/10 text-destructive border-destructive/20" },
  };
  const cfg = map[status] ?? { label: status, cls: "bg-muted text-muted-foreground border-border" };
  return (
    <Badge variant="outline" className={cn(cfg.cls, className)}>
      {cfg.label}
    </Badge>
  );
}

export function Pill({
  children,
  tone = "neutral",
  className,
}: {
  children: React.ReactNode;
  tone?: "neutral" | "success" | "warning" | "info" | "danger";
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "bg-muted text-muted-foreground",
    success: "bg-success/10 text-success",
    warning: "bg-warning/15 text-warning",
    info: "bg-info/10 text-info",
    danger: "bg-destructive/10 text-destructive",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border/70 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
        <Icon className="h-6 w-6" />
      </div>
      <div>
        <p className="font-medium text-foreground">{title}</p>
        {description && (
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  delta,
  deltaTone = "neutral",
  icon: Icon,
  hint,
}: {
  label: string;
  value: string;
  delta?: string;
  deltaTone?: "neutral" | "success" | "warning" | "danger";
  icon: React.ComponentType<{ className?: string }>;
  hint?: string;
}) {
  const toneCls: Record<string, string> = {
    neutral: "text-muted-foreground",
    success: "text-success",
    warning: "text-warning",
    danger: "text-destructive",
  };
  return (
    <div className="min-w-0 rounded-lg border border-border/70 bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
          <p className="break-words text-lg font-semibold tracking-tight text-foreground tnum leading-tight sm:text-2xl">{value}</p>
          {delta && (
            <p className={cn("text-xs font-medium", toneCls[deltaTone])}>{delta}</p>
          )}
          {hint && !delta && (
            <p className="text-xs text-muted-foreground">{hint}</p>
          )}
        </div>
        <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:flex">
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </div>
  );
}

export function SectionCard({
  title,
  description,
  right,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  description?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div className={cn("min-w-0 rounded-lg border border-border/70 bg-card shadow-sm", className)}>
      {(title || right) && (
        <div className="flex flex-col items-stretch justify-between gap-3 border-b border-border/70 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="min-w-0">
            {title && <h3 className="text-sm font-semibold text-foreground">{title}</h3>}
            {description && <p className="text-xs text-muted-foreground">{description}</p>}
          </div>
          {right && <div className="min-w-0 max-w-full [&>div]:flex-wrap [&_input]:max-w-full">{right}</div>}
        </div>
      )}
      <div className={bodyClassName ?? "p-3"}>{children}</div>
    </div>
  );
}
