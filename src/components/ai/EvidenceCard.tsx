"use client";
import { signalSnapshotIdentity } from "@/lib/ai/signals";

import { Sparkles, ArrowUpRight, Wand2, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStore } from "@/lib/store";
import { useLocale } from "@/lib/useLocale";
import { useSignals } from "@/hooks/useSignals";
import { signalCopy } from "@/lib/ai/copy";
import { moduleForAction, signalForModule, type AttentionSignal } from "@/lib/ai/signals";
import type { ModuleKey } from "@/lib/types";
import { useState, useCallback, useEffect, useRef } from "react";
import { csrfToken } from "@/lib/client/csrf";
import { renderDeterministicNarration } from "@/lib/ai/narrationScaffold";
import type { AiTelemetryEvent, AiTelemetryCategory } from "@/lib/ai/telemetrySchema";

const NARRATABLE_CATEGORIES = new Set<string>([
  "receivables.overdue",
  "money.unmatched",
  "stock.low",
  "payables.due",
  "period.close",
]);

function toTelemetryCategory(signalId?: string): AiTelemetryCategory | undefined {
  if (signalId && NARRATABLE_CATEGORIES.has(signalId)) {
    return signalId as AiTelemetryCategory;
  }
  return undefined;
}

function emitClientTelemetry(businessId: string, event: AiTelemetryEvent): void {
  const token = csrfToken();
  if (!token || !businessId) return;
  fetch("/api/v1/ai/events", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-business-id": businessId,
      "x-csrf-token": token,
    },
    credentials: "same-origin",
    body: JSON.stringify(event),
  }).catch(() => {
    // Non-blocking telemetry
  });
}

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

/** Hook for AI narration (rephrase) with abort/reset on business/period/locale/signal/asOf changes. */
function useNarration(signal: AttentionSignal | null, locale: string, capabilities: { narrationAvailable: boolean }) {
  const [narrationState, setNarrationState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [narrationText, setNarrationText] = useState<string>("");
  const [narrationSource, setNarrationSource] = useState<"template" | "provider">("template");
  const abortRef = useRef<AbortController | null>(null);
  const lastRequestKeyRef = useRef<string>("");

  // Build request key that changes when business/period/locale/signal/asOf changes
  const businessId = useStore((state) => state.business.id);
  const period = useStore((state) => state.selectedPeriod);
  const requestKey = `${businessId}:${period}:${signal?.id}:${locale}:${signal?.asOf}:${signal?.acknowledgementKey}`;

  // Abort and reset when request key changes (business/period/locale/signal/asOf changed)
  useEffect(() => {
    if (lastRequestKeyRef.current && requestKey !== lastRequestKeyRef.current) {
      abortRef.current?.abort();
      setNarrationState("idle");
      setNarrationText("");
      setNarrationSource("template");
    }
    lastRequestKeyRef.current = requestKey;
  }, [requestKey]);

  // Reset when signal becomes null
  useEffect(() => {
    if (!signal) {
      abortRef.current?.abort();
      setNarrationState("idle");
      setNarrationText("");
      setNarrationSource("template");
    }
  }, [signal]);

  const rephrase = useCallback(async () => {
    if (!signal || !capabilities.narrationAvailable) return;
    
    const loc = locale === "hi" ? "hi" : "en";
    const category = toTelemetryCategory(signal.id);

    // Get CSRF token from cookie
    const csrfTokenValue = csrfToken();
    if (!csrfTokenValue) {
      const fallback = renderDeterministicNarration(signal, loc);
      setNarrationText(fallback.text);
      setNarrationSource("template");
      setNarrationState("success");
      return;
    }

    // Telemetry: narration requested
    emitClientTelemetry(businessId, {
      name: "ai.narration.requested",
      ...(category ? { category } : {}),
      locale: loc,
    });

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setNarrationState("loading");

    try {
      const response = await fetch("/api/v1/ai/narrate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-business-id": businessId,
          "x-csrf-token": csrfTokenValue, // CSRF header for same-origin business header
        },
        credentials: "same-origin",
        redirect: "error",
        signal: controller.signal,
        body: JSON.stringify({
          signalId: signal.id,
          period: signal.period,
          locale: loc,
        }),
      });

      if (controller.signal.aborted) return;

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        if (response.status === 404 && error.error?.code === "NARRATION_DISABLED") {
          // Server says narration not available - explicitly render deterministic template
          const fallback = renderDeterministicNarration(signal, loc);
          setNarrationText(fallback.text);
          setNarrationSource("template");
          setNarrationState("success");
          return;
        }
        throw new Error(error.error?.message || "Narration failed");
      }

      let data: any = null;
      try {
        data = await response.json();
      } catch {
        // Malformed JSON handled by fallback below
      }

      const res = data?.data;
      const expectedLocale = loc;
      // Strict response validation: data must be an object with valid types and matching identity
      if (
        res &&
        typeof res === "object" &&
        typeof res.narration === "string" &&
        res.narration.trim().length > 0 &&
        (res.source === "provider" || res.source === "template") &&
        res.signalId === signal.id &&
        res.period === signal.period &&
        res.locale === expectedLocale &&
        res.asOf === signal.asOf &&
        res.snapshotIdentity === signalSnapshotIdentity(signal)
      ) {
        setNarrationText(res.narration);
        setNarrationSource(res.source);
        setNarrationState("success");

        // Telemetry: narration served
        emitClientTelemetry(businessId, {
          name: "ai.narration.served",
          ...(category ? { category } : {}),
          locale: loc,
          source: res.source === "provider" ? "provider" : "template",
        });
      } else {
        // HTTP 200 with missing data ({}), malformed types, or identity mismatch:
        // guaranteed terminal state with deterministic fallback
        const fallback = renderDeterministicNarration(signal, loc);
        setNarrationText(fallback.text);
        setNarrationSource("template");
        setNarrationState("success");

        // Telemetry: fallback
        emitClientTelemetry(businessId, {
          name: "ai.narration.fallback",
          ...(category ? { category } : {}),
          locale: loc,
          fallbackReason: "malformed",
        });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      // On error (404, network error, timeout), explicitly fall back to deterministic template
      const fallback = renderDeterministicNarration(signal, loc);
      setNarrationText(fallback.text);
      setNarrationSource("template");
      setNarrationState("success");

      // Telemetry: fallback
      emitClientTelemetry(businessId, {
        name: "ai.narration.fallback",
        ...(category ? { category } : {}),
        locale: loc,
        fallbackReason: "error",
      });
    }
  }, [signal, locale, capabilities.narrationAvailable, businessId]);

  const copyToClipboard = useCallback(async () => {
    if (!signal) return;
    // Clipboard copies deterministic template ONLY, never unverified provider text
    const deterministic = renderDeterministicNarration(signal, locale === "hi" ? "hi" : "en");
    try {
      await navigator.clipboard.writeText(deterministic.text);
    } catch {
      // Clipboard API failed - silent fail per compact UI
    }
  }, [signal, locale]);

  return { narrationState, narrationText, narrationSource, rephrase, copyToClipboard };
}

/**
 * One conditional card for the module that owns the signal. It renders nothing
 * when the signal is normal, when the role cannot read it, or when the read
 * failed. That is the prominence contract: evidence earns the pixels.
 */
export function EvidenceCard({ module, className = "" }: { module: ModuleKey; className?: string }) {
  const setModule = useStore((state) => state.setModule);
  const businessId = useStore((state) => state.business.id);
  const { locale } = useLocale();
  const copy = signalCopy(locale);
  const { state, visible, acknowledge, capabilities } = useSignals();

  // Get signal early for hook (hook handles null signal)
  const signal = state === "ready" ? (signalForModule(visible, module) ?? null) : null;

  // AI narration hook - called unconditionally to satisfy React hooks rules
  const { narrationState, narrationText, narrationSource, rephrase, copyToClipboard } = useNarration(signal, locale, capabilities);

  // Telemetry: card viewed
  useEffect(() => {
    if (signal) {
      const category = toTelemetryCategory(signal.id);
      emitClientTelemetry(businessId, {
        name: "ai.card.viewed",
        ...(category ? { category } : {}),
        locale: locale === "hi" ? "hi" : "en",
      });
    }
  }, [signal?.id, businessId, locale]);

  if (state !== "ready") return null;
  if (!signal) return null;

  const target = moduleForAction(signal.next.actionId);
  const money = signal.facts.find((fact) => fact.kind === "money");
  const others = signal.facts.filter((fact) => fact.kind !== "money");

  // Show either AI narration or deterministic template
  const displayText = narrationState === "success" && narrationText ? narrationText : null;
  const isUsingProvider = narrationSource === "provider";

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
                {copy.factLabels[money.label] ? `${copy.factLabels[money.label]}: ` : ""}{money.value}
              </span>
            )}
          </div>

          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {others.map((fact) => (
              <span key={fact.label}>
                {copy.factLabels[fact.label] ?? fact.label}{" "}
                <span className="font-medium text-foreground">{copy.factLabels[fact.value] ?? fact.value}</span>
              </span>
            ))}
            <span>{copy.asOf(formatAsOf(signal.asOf))}</span>
            {isUsingProvider && (
              <span className="ml-2 inline-flex items-center rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                AI assisted
              </span>
            )}
          </p>

          {/* AI Narration / deterministic template display */}
          {displayText && (
            <div className="mt-2 flex items-center gap-2">
              <p className="text-sm text-foreground" data-narration-source={narrationSource}>
                {displayText}
              </p>
              <span
                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                  isUsingProvider
                    ? "border-primary/30 bg-primary/10 text-primary"
                    : "border-muted bg-muted/40 text-muted-foreground"
                }`}
                data-narration-source-badge={narrationSource}
              >
                {isUsingProvider ? "AI assisted" : "Template"}
              </span>
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => {
                if (signal) {
                  const category = toTelemetryCategory(signal.id);
                  emitClientTelemetry(businessId, {
                    name: "ai.card.action_clicked",
                    ...(category ? { category } : {}),
                  });
                }
                if (target) setModule(target);
              }}
            >
              {copy.ctas[signal.id]}
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </Button>
            
            {/* Rephrase with AI button - only when narration eligible and capability available */}
            {signal.narrationEligible && capabilities.narrationAvailable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                onClick={rephrase}
                disabled={narrationState === "loading"}
                aria-label="Rephrase with AI"
              >
                {narrationState === "loading" ? (
                  <>
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
                    <span>Rephrasing…</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3 w-3" aria-hidden="true" />
                    <span>Rephrase with AI</span>
                  </>
                )}
              </Button>
            )}

            {/* Copy template button - always available, copies deterministic template */}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={copyToClipboard}
              aria-label="Copy template"
            >
              <Copy className="h-3 w-3" aria-hidden="true" />
              <span>Copy template</span>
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