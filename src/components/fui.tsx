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
    draft: { label: "Draft", cls: "bg-muted text-foreground/80 border-border font-medium" },
    validated: { label: "Validated", cls: "bg-info/15 text-info border-info/30 font-semibold" },
    posted: { label: "Posted", cls: "bg-success/15 text-success border-success/30 font-semibold" },
    verified: { label: "Verified", cls: "bg-success/15 text-success border-success/30 font-semibold" },
    pending: { label: "Pending", cls: "bg-warning/20 text-warning border-warning/40 font-semibold" },
    failed: { label: "Failed", cls: "bg-destructive/15 text-destructive border-destructive/30 font-semibold" },
    unpaid: { label: "Unpaid", cls: "bg-muted text-foreground/80 border-border font-medium" },
    partial: { label: "Partial", cls: "bg-warning/20 text-warning border-warning/40 font-semibold" },
    paid: { label: "Paid", cls: "bg-success/15 text-success border-success/30 font-semibold" },
    overdue: { label: "Overdue", cls: "bg-destructive/15 text-destructive border-destructive/30 font-semibold" },
  };
  const cfg = map[status] ?? { label: status, cls: "bg-muted text-foreground/80 border-border font-medium" };
  return (
    <Badge variant="outline" className={cn("text-xs tracking-tight", cfg.cls, className)}>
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
    neutral: "bg-muted/80 text-foreground/90 border-border",
    success: "bg-success/15 text-success border-success/30",
    warning: "bg-warning/20 text-warning border-warning/40",
    info: "bg-info/15 text-info border-info/30",
    danger: "bg-destructive/15 text-destructive border-destructive/30",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tnum",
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
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-muted/20 px-4 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground shadow-2xs">
        <Icon className="h-5 w-5" />
      </div>
      <div className="space-y-1">
        <p className="font-semibold text-foreground text-sm tracking-tight">{title}</p>
        {description && (
          <p className="mt-1 max-w-sm text-sm text-muted-foreground leading-normal">{description}</p>
        )}
      </div>
      {action && <div className="mt-1">{action}</div>}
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
    <div className="min-w-0 rounded-lg border border-border bg-card p-3.5 shadow-2xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {label}
          </p>
          <p className="break-words text-xl font-bold tracking-tight text-foreground tnum leading-tight sm:text-2xl">{value}</p>
          {delta && (
            <p className={cn("text-xs font-semibold tnum", toneCls[deltaTone])}>{delta}</p>
          )}
          {hint && !delta && (
            <p className="text-xs text-muted-foreground leading-normal">{hint}</p>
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
    <div className={cn("min-w-0 rounded-lg border border-border bg-card shadow-2xs", className)}>
      {(title || right) && (
        <div className="flex flex-col items-stretch justify-between gap-2.5 border-b border-border px-3.5 py-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="min-w-0 flex-1">
            {title && <h3 className="text-sm font-semibold tracking-tight text-foreground">{title}</h3>}
            {description && <p className="mt-0.5 text-xs text-muted-foreground leading-normal">{description}</p>}
          </div>
          {right && <div className="min-w-0 max-w-full [&>div]:flex-wrap [&_input]:max-w-full">{right}</div>}
        </div>
      )}
      <div className={cn("min-w-0 p-3", bodyClassName)}>{children}</div>
    </div>
  );
}
