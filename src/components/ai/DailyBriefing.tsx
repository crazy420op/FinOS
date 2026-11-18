"use client";

import { Sparkles, RefreshCw, ArrowUpRight, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { periodLabel } from "@/lib/client/reports";
import { useStore } from "@/lib/store";
import { useLocale } from "@/lib/useLocale";
import { useSignals } from "@/hooks/useSignals";
import { signalCopy } from "@/lib/ai/copy";
import { moduleForAction, topSignals, type AttentionSignal } from "@/lib/ai/signals";

function formatAsOf(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

const SEVERITY_TONE: Record<AttentionSignal["severity"], string> = {
  critical: "border-destructive/40 text-destructive",
  attention: "border-warning/40 text-warning",
  info: "border-border text-muted-foreground",
};

export function DailyBriefing({ className = "" }: { className?: string }) {
  const period = useStore((state) => state.selectedPeriod);
  const setModule = useStore((state) => state.setModule);
  const { locale } = useLocale();
  const copy = signalCopy(locale);
  const { state, feed, visible, acknowledge, retry } = useSignals();

  if (state === "denied") return null;

  const rows = topSignals(visible);
  const unavailable = feed?.checks.unavailable ?? [];

  return (
    <section
      aria-labelledby="daily-briefing-title"
      aria-busy={state === "loading"}
      className={`rounded-lg border border-primary/20 bg-card ${className}`}
      data-assistant-briefing="deterministic"
    >
      <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <h2 id="daily-briefing-title" className="text-sm font-semibold text-foreground">
              {copy.today}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {copy.subtitle} <span className="whitespace-nowrap">· {periodLabel(period)}</span>
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          onClick={retry}
          aria-label={copy.retry}
          title={copy.retry}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </header>

      <div className="px-4 py-3">
        {state === "loading" && (
          <div role="status" className="space-y-2">
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        )}

        {state === "unavailable" && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-muted-foreground">{copy.unavailable}</p>
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              {copy.retry}
            </Button>
          </div>
        )}

        {state === "ready" && rows.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {feed && feed.signals.length > 0 ? copy.allAcknowledged : copy.nothingVerified}
          </p>
        )}

        {state === "ready" && rows.length > 0 && (
          <ul className="divide-y">
            {rows.map((signal) => {
              const money = signal.facts.find((fact) => fact.kind === "money");
              const others = signal.facts.filter((fact) => fact.kind !== "money");
              const target = moduleForAction(signal.next.actionId);
              return (
                <li key={signal.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${SEVERITY_TONE[signal.severity]}`}
                      >
                        {copy.severity[signal.severity]}
                      </span>
                      <p className="truncate text-sm font-medium text-foreground">
                        {copy.titles[signal.id]}
                      </p>
                    </div>
                    {money && (
                      <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                        {money.value}
                      </p>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {others.map((fact) => (
                      <span key={fact.label}>
                        {copy.factLabels[fact.label] ?? fact.label}{" "}
                        <span className="font-medium text-foreground">{copy.factLabels[fact.value] ?? fact.value}</span>
                      </span>
                    ))}
                    <span>{copy.asOf(formatAsOf(signal.asOf))}</span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => target && setModule(target)}
                    >
                      {copy.ctas[signal.id]}
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => acknowledge(signal)}
                    >
                      {copy.acknowledge}
                    </Button>
                    <a
                      href={signal.source.path}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto text-[11px] font-medium text-primary underline underline-offset-4"
                    >
                      {copy.viewSource}: {copy.sourceLabel[signal.source.label] ?? signal.source.label}
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <footer className="space-y-1 border-t px-4 py-2 text-[11px] text-muted-foreground">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span>
            {state === "loading" ? copy.checking : copy.checksRan(feed?.checks.ran ?? 0, feed?.checks.total ?? 6)}
            {unavailable.length > 0 &&
              ` · ${unavailable.map((id) => copy.titles[id]).join(", ")} ${copy.unavailableLabel}`}
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            {copy.readOnly}
          </span>
        </p>
        <details className="text-[11px]">
          <summary className="cursor-pointer select-none text-muted-foreground">
            {copy.firstRunTitle}
          </summary>
          <p className="mt-1 text-muted-foreground">{copy.firstRunBody}</p>
        </details>
      </footer>
    </section>
  );
}
