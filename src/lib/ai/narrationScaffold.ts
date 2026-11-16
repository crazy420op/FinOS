// Client-safe bilingual deterministic narration scaffold.
// 
// This module provides the ONLY allowed narration templates per signal ID and locale.
// The server renders exact facts from validated AttentionSignal into these scaffolds.
// No model text, no hallucinations, no free-form provider output reaches the client.
// 
// Contract: 
// - Only known bilingual phrasing scaffold variants per signal ID
// - GST readiness (gst.readiness) is explicitly excluded — never narrated
// - Locale: en | hi only
// - Returns structured identity: signalId, period, locale, asOf, assisted, source, template

import type { AttentionSignal, SignalId } from "./signals";

export type NarrationLocale = "en" | "hi";

export interface NarrationScaffold {
  /** The signal ID this scaffold applies to */
  signalId: SignalId;
  /** The locale this scaffold is for */
  locale: NarrationLocale;
  /** The deterministic template with {fact} placeholders */
  template: string;
  /** Ordered list of fact labels used in the template */
  factLabels: string[];
  /** The CTA label for the next action */
  ctaLabel: string;
}

export interface RenderedNarration {
  signalId: SignalId;
  period: string;
  locale: NarrationLocale;
  asOf: string;
  /** Whether provider-assisted narration was used (vs deterministic template) */
  assisted: boolean;
  /** Source of narration: "template" | "provider" */
  source: "template" | "provider";
  /** The final rendered text */
  text: string;
}

// Scaffold definitions per signal ID and locale
// Each template uses {factLabel} placeholders that are replaced with exact signal fact values
const SCAFFOLDS: readonly NarrationScaffold[] = Object.freeze([
  // receivables.overdue
  {
    signalId: "receivables.overdue",
    locale: "en",
    template: "{partiesOverdue} parties overdue; {outstanding} outstanding. {ctaLabel}.",
    factLabels: ["partiesOverdue", "outstanding"],
    ctaLabel: "Review collections",
  },
  {
    signalId: "receivables.overdue",
    locale: "hi",
    template: "{partiesOverdue} पार्टियाँ बकाया; {outstanding} बकाया। {ctaLabel}।",
    factLabels: ["partiesOverdue", "outstanding"],
    ctaLabel: "वसूली देखें",
  },
  // money.unmatched
  {
    signalId: "money.unmatched",
    locale: "en",
    template: "{itemsToReview} items to review; {unmatchedAmount} unmatched. {ctaLabel}.",
    factLabels: ["itemsToReview", "unmatchedAmount"],
    ctaLabel: "Review reconciliation",
  },
  {
    signalId: "money.unmatched",
    locale: "hi",
    template: "{itemsToReview} आइटम जाँचने हैं; {unmatchedAmount} बेमेल। {ctaLabel}।",
    factLabels: ["itemsToReview", "unmatchedAmount"],
    ctaLabel: "मिलान करें",
  },
  // stock.low
  {
    signalId: "stock.low",
    locale: "en",
    template: "{itemsLow} items at or below reorder; {itemsOut} out of stock. {ctaLabel}.",
    factLabels: ["itemsLow", "itemsOut"],
    ctaLabel: "Review stock",
  },
  {
    signalId: "stock.low",
    locale: "hi",
    template: "{itemsLow} आइटम रीऑर्डर पर या नीचे; {itemsOut} स्टॉक ख़त्म। {ctaLabel}。",
    factLabels: ["itemsLow", "itemsOut"],
    ctaLabel: "स्टॉक देखें",
  },
  // payables.due
  {
    signalId: "payables.due",
    locale: "en",
    template: "{partiesDue} suppliers due; {payable} payable. {ctaLabel}.",
    factLabels: ["partiesDue", "payable"],
    ctaLabel: "Review purchases",
  },
  {
    signalId: "payables.due",
    locale: "hi",
    template: "{partiesDue} सप्लायर देय; {payable} देय। {ctaLabel}।",
    factLabels: ["partiesDue", "payable"],
    ctaLabel: "खरीद देखें",
  },
  // period.close
  {
    signalId: "period.close",
    locale: "en",
    template: "Period {status} {closedOn}. {ctaLabel}.",
    factLabels: ["status", "closedOn"],
    ctaLabel: "Review periods",
  },
  {
    signalId: "period.close",
    locale: "hi",
    template: "पीरियड {status} {closedOn}। {ctaLabel}。",
    factLabels: ["status", "closedOn"],
    ctaLabel: "पीरियड देखें",
  },
]);

/** Get all allowlisted scaffolds for a given signal ID and locale. Returns empty array if none found (e.g., GST readiness). */
export function getAllowlistedScaffolds(signalId: SignalId, locale: NarrationLocale): NarrationScaffold[] {
  return SCAFFOLDS.filter((s) => s.signalId === signalId && s.locale === locale);
}

/** Get the scaffold for a given signal ID and locale. Returns null if not found (e.g., GST readiness). */
export function getScaffold(signalId: SignalId, locale: NarrationLocale): NarrationScaffold | null {
  return SCAFFOLDS.find((s) => s.signalId === signalId && s.locale === locale) ?? null;
}

/**
 * Server renders facts into a scaffold template.
 * Replaces placeholders with verified facts from the signal.
 */
export function renderScaffoldWithFacts(
  scaffold: NarrationScaffold,
  signal: AttentionSignal,
): string {
  const factValues: Record<string, string> = {};
  for (const fact of signal.facts) {
    factValues[fact.label] = fact.value;
  }

  let text = scaffold.template;
  for (const label of scaffold.factLabels) {
    const value = factValues[label] ?? "";
    text = text.replace(new RegExp(`\\{${label}\\}`, "g"), value);
  }
  return text.replace(/\{ctaLabel\}/g, scaffold.ctaLabel);
}

/** Render a deterministic narration from a signal using the scaffold. Never calls a provider. */
export function renderDeterministicNarration(
  signal: AttentionSignal,
  locale: NarrationLocale,
): RenderedNarration {
  const scaffold = getScaffold(signal.id, locale);
  if (!scaffold) {
    // Fallback: simple concatenation of facts (should not happen for narratable signals)
    const factStrings = signal.facts.map((f) => `${f.label}: ${f.value}`).join("; ");
    return {
      signalId: signal.id,
      period: signal.period,
      locale,
      asOf: signal.asOf,
      assisted: false,
      source: "template",
      text: `${signal.id} — ${factStrings}. ${signal.next.label}.`,
    };
  }

  const text = renderScaffoldWithFacts(scaffold, signal);

  return {
    signalId: signal.id,
    period: signal.period,
    locale,
    asOf: signal.asOf,
    assisted: false,
    source: "template",
    text,
  };
}

/** Check if a signal is narratable (has a scaffold and is not GST readiness) */
export function isNarratableSignal(signalId: SignalId): boolean {
  return getScaffold(signalId, "en") !== null;
}

/** Get all narratable signal IDs */
export function getNarratableSignalIds(): SignalId[] {
  return ["receivables.overdue", "money.unmatched", "stock.low", "payables.due", "period.close"];
}