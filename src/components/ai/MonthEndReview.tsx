"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarCheck, RefreshCw, X, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStore } from "@/lib/store";
import { useLocale } from "@/lib/useLocale";
import { useSignals, type SignalState } from "@/hooks/useSignals";
import { signalCopy } from "@/lib/ai/copy";
import type { AttentionSignal } from "@/lib/ai/signals";

function monthEnd(period: string): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}`;
}

function inr(value: unknown): string {
  const raw = typeof value === "string" ? value : "";
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return "Unavailable";
  const negative = raw.startsWith("-");
  const [whole, fraction = "00"] = raw.replace("-", "").split(".");
  return `${negative ? "-" : ""}INR ${groupIndian(whole)}.${fraction.padEnd(2, "0").slice(0, 2)}`;
}

function displayDate(value: string): string {
  const date = new Date(value.length > 10 ? value : `${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

type PeriodRow = {
  periodKey?: string;
  status?: string;
  closedAt?: string;
};

type ProfitRow = {
  totalIncome?: string;
  totalExpenses?: string;
  netProfit?: string;
};

export function MonthEndReview() {
  const [open, setOpen] = useState(false);
  return open ? (
    <MonthEndPanel onClose={() => setOpen(false)} />
  ) : (
    <div className="flex justify-end">
      <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
        <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
        Month-end review
      </Button>
    </div>
  );
}

function MonthEndPanel({ onClose }: { onClose: () => void }) {
  const businessId = useStore((state) => state.business.id);
  const period = useStore((state) => state.selectedPeriod);
  const { locale } = useLocale();
  const copy = signalCopy(locale);
  const { state: signalState, feed, retry } = useSignals();
  const [profit, setProfit] = useState<ProfitRow | null>(null);
  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retrievedAt, setRetrievedAt] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const from = `${period}-01`;
  const to = monthEnd(period);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setProfit(null);
    setPeriods([]);
    setRetrievedAt(null);

    const headers = { "x-business-id": businessId };
    const options = {
      cache: "no-store" as RequestCache,
      credentials: "same-origin" as RequestCredentials,
      redirect: "error" as RequestRedirect,
      signal: controller.signal,
    };

    void Promise.all([
      fetch(`/api/v1/reports/profit-loss?from=${from}&to=${to}`, { ...options, headers }),
      fetch("/api/v1/periods", { ...options, headers }),
    ])
      .then(async ([profitResponse, periodsResponse]) => {
        if (!profitResponse.ok) throw new Error("profit-loss");
        const profitBody = (await profitResponse.json()) as { data?: ProfitRow };
        let periodRows: PeriodRow[] = [];
        if (periodsResponse.ok) {
          const periodBody = (await periodsResponse.json()) as { data?: PeriodRow[] };
          if (Array.isArray(periodBody.data)) periodRows = periodBody.data;
        }
        if (controller.signal.aborted) return;
        setProfit(profitBody.data ?? null);
        setPeriods(periodRows);
        setRetrievedAt(new Date().toLocaleTimeString("en-IN"));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [businessId, from, to, attempt]);

  const byId = useMemo(() => {
    const map = new Map<string, AttentionSignal>();
    for (const signal of feed?.signals ?? []) map.set(signal.id, signal);
    return map;
  }, [feed]);

  const periodRow = periods.find((row) => row.periodKey === period);

  function refresh() {
    retry();
    setAttempt((value) => value + 1);
  }

  return (
    <section className="rounded-lg border bg-card" aria-labelledby="month-end-title">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
        <div>
          <h2 id="month-end-title" className="text-sm font-semibold">Month-end review</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Read-only packet for {period}. Nothing is filed or sent.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs" onClick={refresh}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={onClose} aria-label="Close review">
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </header>

      {loading && (
        <p role="status" className="px-4 py-3 text-sm text-muted-foreground">Reading the review sources...</p>
      )}
      {failed && (
        <p role="alert" className="px-4 py-3 text-sm text-muted-foreground">
          {copy.unavailable} {copy.readOnly}
        </p>
      )}

      <ul className="divide-y">
        <ReviewRow
          label="Profit & loss"
          value={profit ? `Income ${inr(profit.totalIncome)} · Expenses ${inr(profit.totalExpenses)} · Net ${inr(profit.netProfit)}` : loading ? "Reading..." : failed ? "Unavailable" : "Unavailable for your role"}
          sourcePath={`/api/v1/reports/profit-loss?from=${from}&to=${to}`}
          copy={copy}
        />
        <ReviewRow
          label={copy.titles["receivables.overdue"]}
          value={summary(byId.get("receivables.overdue"), signalState, copy)}
          sourcePath={byId.get("receivables.overdue")?.source.path}
          copy={copy}
        />
        <ReviewRow
          label={copy.titles["money.unmatched"]}
          value={summary(byId.get("money.unmatched"), signalState, copy)}
          sourcePath={byId.get("money.unmatched")?.source.path}
          copy={copy}
        />
        <ReviewRow
          label={copy.titles["gst.readiness"]}
          value={summary(byId.get("gst.readiness"), signalState, copy)}
          sourcePath={byId.get("gst.readiness")?.source.path}
          copy={copy}
        />
        <ReviewRow
          label="Period status"
          value={failed ? "Unavailable" : periodRow ? (periodRow.status === "CLOSED" ? `Locked${periodRow.closedAt ? ` on ${displayDate(periodRow.closedAt)}` : ""}` : "Open") : "Not opened"}
          sourcePath="/api/v1/periods"
          copy={copy}
        />
      </ul>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-[11px] text-muted-foreground">
        <span>
          Signals: {signalState === "ready" ? `${feed?.checks.ran ?? 0} of ${feed?.checks.total ?? 6} checks ran` : signalState === "denied" ? "unavailable for your role" : signalState === "loading" ? "checking" : "unable to verify"}
          {retrievedAt ? ` · P&L retrieved ${retrievedAt}` : ""}
        </span>
        <span>Preparation only. Nothing has been filed.</span>
      </footer>
    </section>
  );
}

function summary(signal: AttentionSignal | undefined, state: SignalState, copy: ReturnType<typeof signalCopy>): string {
  if (state === "loading") return "Checking...";
  if (state === "denied") return "Unavailable for your role";
  if (state === "unavailable") return "Unable to verify right now.";
  if (!signal) return "No verified exception in this period.";
  return signal.facts
    .map((fact) => {
      const label = copy.factLabels[fact.label] ?? fact.label;
      const value = copy.factLabels[fact.value] ?? fact.value;
      return `${label}: ${value}`;
    })
    .join(" · ");
}

function ReviewRow({
  label,
  value,
  sourcePath,
  copy,
}: {
  label: string;
  value: string;
  sourcePath?: string;
  copy: ReturnType<typeof signalCopy>;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="mt-0.5 break-words text-sm text-foreground">{value}</p>
      </div>
      {sourcePath && (
        <a
          href={sourcePath}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary underline underline-offset-4"
        >
          {copy.viewSource}
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </a>
      )}
    </li>
  );
}
