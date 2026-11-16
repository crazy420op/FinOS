"use client";

import { Sparkles, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStore } from "@/lib/store";
import { useLocale } from "@/lib/useLocale";
import { useSignals } from "@/hooks/useSignals";
import { signalCopy } from "@/lib/ai/copy";
import { moduleForAction, signalForModule, type AttentionSignal } from "@/lib/ai/signals";
import type { ModuleKey } from "@/lib/types";

const TONE: Record<AttentionSignal["severity"], string> = {
  critical: "border-destructive/40 text-destructive",
  attention: "border-warning/40 text-warning",
  info: "border-border text-muted-foreground",
};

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

/**
 * One conditional card for the module that owns the signal. It renders nothing
 * when the signal is normal, when the role cannot read it, or when the read
 * failed. That is the prominence contract: evidence earns the pixels.
 */
export function EvidenceCard({ module, className = "" }: { module: ModuleKey; className?: string }) {
  const setModule = useStore((state) => state.setModule);
  const { locale } = useLocale();
  const copy = signalCopy(locale);
  const { state, visible, acknowledge } = useSignals();

  if (state !== "ready") return null;
  const signal = signalForModule(visible, module);
  if (!signal) return null;

  const target = moduleForAction(signal.next.actionId);
  const money = signal.facts.find((fact) => fact.kind === "money");
  const others = signal.facts.filter((fact) => fact.kind !== "money");

  return (
    <section
      aria-label={`${copy.titles[signal.id]} assistant note`}
      className={`rounded-lg border border-primary/20 bg-card px-4 py-3 ${className}`}
      data-assistant-card="deterministic"
    >
      <div className="flex items-start gap-2.5">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">{copy.titles[signal.id]}</h2>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${TONE[signal.severity]}`}
            >
              {copy.severity[signal.severity]}
            </span>
            {money && (
              <span className="ml-auto font-mono text-sm font-semibold tabular-nums text-foreground">
                {money.value}
              </span>
            )}
          </div>

          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {others.map((fact) => (
              <span key={fact.label}>
                {copy.factLabels[fact.label] ?? fact.label}{" "}
                <span className="font-medium text-foreground">{fact.value}</span>
              </span>
            ))}
            <span>{copy.asOf(formatAsOf(signal.asOf))}</span>
          </p>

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
              {copy.viewSource}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
