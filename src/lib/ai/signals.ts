// Shared, client-safe attention-signal contract.
//
// Deterministic signals are computed on the server from bounded report reads.
// Nothing here accepts free-form provider output, a URL or a mutation action.
// Keep this module dependency-free apart from type-only imports so the client
// bundle can render a card without pulling domain or server code.

import type { ModuleKey } from "@/lib/types";
import type { CatalogActionId } from "@/lib/copilot/types";

export type SignalId =
  | "receivables.overdue"
  | "money.unmatched"
  | "gst.readiness"
  | "stock.low"
  | "payables.due"
  | "period.close";

export type SignalSeverity = "info" | "attention" | "critical";
export type SignalCadence = "event" | "chronic";
export type SignalFactKind = "money" | "count" | "date" | "state" | "text";

export type SignalSourceKey =
  | "receivables-aging"
  | "payables-aging"
  | "reconciliation-exceptions"
  | "gst-preparation"
  | "stock-report"
  | "periods";

export interface SignalFact {
  /** Approved copy key. The client maps it; never render a provider string. */
  label: string;
  /** Exact server string. Money already carries the INR prefix and grouping. */
  value: string;
  kind: SignalFactKind;
}

export interface AttentionSignal {
  id: SignalId;
  severity: SignalSeverity;
  cadence: SignalCadence;
  period: string;
  /** Business date the facts were read for. */
  asOf: string;
  /** 1-4 exact facts. No free text. */
  facts: SignalFact[];
  source: { label: SignalSourceKey; path: string };
  next: { actionId: CatalogActionId; label: string };
  /** Freshness info: maxAgeMinutes for staleness, stale boolean, and retrieval timestamps. */
  freshness: {
    maxAgeMinutes: number;
    stale: boolean;
    /** ISO timestamp when the signal facts were retrieved/generated. */
    generatedAt: string;
    /** ISO timestamp when the signal facts expire and should be refetched. */
    expiresAt: string;
  };
  /** Stable until the amount, count or state changes. */
  acknowledgementKey: string;
  /** Display string, for ordering only. Never parsed for money math. */
  amountPaise?: string;
  /** Whether this signal is eligible for AI narration (provider-assisted rephrase). */
  narrationEligible?: boolean;
}

export interface SignalFeed {
  period: string;
  asOf: string;
  /** ISO timestamp when the feed was generated. */
  generatedAt: string;
  /** ISO timestamp when the feed expires and should be refetched. */
  expiresAt: string;
  signals: AttentionSignal[];
  checks: {
    total: number;
    ran: number;
    unavailable: SignalId[];
  };
  /** Server capability flags: whether narration is available for this business. */
  capabilities: {
    narrationAvailable: boolean;
  };
}

export const DASHBOARD_LIMIT = 3;

export const SIGNAL_IDS: readonly SignalId[] = Object.freeze([
  "receivables.overdue",
  "money.unmatched",
  "gst.readiness",
  "stock.low",
  "payables.due",
  "period.close",
]);

const SEVERITY_RANK: Record<SignalSeverity, number> = {
  critical: 0,
  attention: 1,
  info: 2,
};

const PRIORITY: Record<SignalId, number> = {
  "money.unmatched": 100,
  "gst.readiness": 90,
  "receivables.overdue": 80,
  "period.close": 70,
  "payables.due": 60,
  "stock.low": 50,
};

/** One signal per merchant module. Dashboard has its own multi-signal card. */
export const MODULE_SIGNAL: Readonly<Partial<Record<ModuleKey, SignalId>>> = Object.freeze({
  sales: "receivables.overdue",
  purchases: "payables.due",
  collections: "money.unmatched",
  gst: "gst.readiness",
  inventory: "stock.low",
  reports: "period.close",
  accounting: "period.close",
});

function compareAmount(a: AttentionSignal, b: AttentionSignal): number {
  if (!a.amountPaise || !b.amountPaise) return 0;
  const left = BigInt(a.amountPaise);
  const right = BigInt(b.amountPaise);
  return right > left ? 1 : right < left ? -1 : 0;
}

export function sortSignals(signals: readonly AttentionSignal[]): AttentionSignal[] {
  return [...signals].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      PRIORITY[b.id] - PRIORITY[a.id] ||
      compareAmount(a, b),
  );
}

export function topSignals(signals: readonly AttentionSignal[], limit = DASHBOARD_LIMIT): AttentionSignal[] {
  return sortSignals(signals).slice(0, Math.max(0, limit));
}

export function signalForModule(
  signals: readonly AttentionSignal[],
  module: ModuleKey,
): AttentionSignal | undefined {
  const id = MODULE_SIGNAL[module];
  if (!id) return undefined;
  return sortSignals(signals).find((signal) => signal.id === id);
}

/** The only actions a card may open. All are navigation, never mutation. */
export function moduleForAction(action: CatalogActionId): ModuleKey | null {
  switch (action) {
    case "nav.dashboard": return "dashboard";
    case "nav.sales": return "sales";
    case "nav.purchases": return "purchases";
    case "nav.inventory": return "inventory";
    case "nav.parties": return "parties";
    case "nav.collections": return "collections";
    case "nav.accounting": return "accounting";
    case "nav.gst": return "gst";
    case "nav.reports": return "reports";
    case "nav.operations": return "operations";
    default: return null;
  }
}
/** Canonical identity of the facts used for narration, excluding retrieval time. */
export function signalSnapshotIdentity(signal: AttentionSignal): string {
  return JSON.stringify([signal.id, signal.period, signal.asOf, signal.severity, signal.facts.map(f => [f.label, f.kind, f.value]), signal.acknowledgementKey]);
}
