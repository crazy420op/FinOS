// Copilot core — typed context / intent / action / result schemas.
//
// Client-safe and dependency free: no server imports, no network, no store.
// The only cross-module dependency is `ModuleKey` from `../types` (a pure
// type) so the UI, the CommandPalette and the server provider can share one
// closed catalog without importing each other.
//
// Security invariants enforced by construction:
// - every executable action id must exist in `catalog.ts` (closed allowlist);
// - there is intentionally NO mutation action id (no delete/post/approve/...);
// - provider/model output is validated against the same allowlist before use.

import type { ModuleKey } from "../types";

/** Module navigation targets (mirrors `ModuleKey` in `../types`). */
export type CopilotModule = ModuleKey;

/** Dialog triggers understood by the store (`triggers.*` in `../lib/store`). */
export type TriggerKey =
  | "newInvoice"
  | "newBill"
  | "newReceipt"
  | "newPayment"
  | "newParty"
  | "newItem"
  | "newJournal";

export type ActionKind =
  | "navigate"
  | "open-dialog"
  | "filter"
  | "explain"
  | "export"
  | "help";

/** Closed set of executable action ids. Extend only via `catalog.ts`. */
export type CatalogActionId =
  | "nav.dashboard"
  | "nav.sales"
  | "nav.purchases"
  | "nav.inventory"
  | "nav.parties"
  | "nav.collections"
  | "nav.accounting"
  | "nav.gst"
  | "nav.reports"
  | "nav.operations"
  | "act.newInvoice"
  | "act.newBill"
  | "act.newReceipt"
  | "act.newPayment"
  | "act.newParty"
  | "act.newItem"
  | "act.newJournal"
  | "exp.tally"
  | "exp.gstr1"
  | "exp.gstr3b"
  | "exp.irn"
  | "exp.upi"
  | "help.shortcuts"
  | "help.settings"
  | "help.api"
  | "help.lang"
  | "explain.ledgerBalance"
  | "explain.outstanding"
  | "explain.tax"
  | "explain.lockedPeriod"
  | "explain.gst"
  | "filter.invoices.overdue"
  | "filter.invoices.unpaid"
  | "filter.parties.customers"
  | "filter.items.lowStock";

export interface PeriodLockInfo {
  locked: boolean;
  lockedAt?: string;
  lockedBy?: string;
  reason?: string;
}

/**
 * Minimal, PII-free view of the app needed to resolve an utterance.
 * Callers must build this from already-redacted values (see
 * `src/lib/server/copilot/context.ts` on the server). Raw user text is
 * passed separately to the resolver and is never stored here.
 */
export interface CopilotContext {
  activeModule: CopilotModule | null;
  /** YYYY-MM */
  selectedPeriod: string;
  /** Effective permission strings for the caller (see `permissions.ts`). */
  permissions: readonly string[];
  role?: string;
  locale?: string;
  periodLocks: Readonly<Record<string, PeriodLockInfo>>;
}

/**
 * Read-only filter descriptor. The resolver may attach one to a navigation
 * action; the UI applies it as a list filter only — it never mutates data.
 */
export type CopilotFilter =
  | { kind: "invoices"; collectionState: "overdue" | "unpaid" }
  | { kind: "parties"; partyType: "customer" }
  | { kind: "items"; lowStockOnly: true };

export type CopilotIntentType =
  | "navigate"
  | "open-dialog"
  | "filter"
  | "explain"
  | "export"
  | "help"
  | "clarify"
  | "blocked"
  | "unknown";

export interface CopilotIntent {
  type: CopilotIntentType;
  /** Intent confidence in [0,1], deterministic (no randomness). */
  confidence: number;
  /** Redacted, truncated copy of the input the intent was derived from. */
  redactedInput: string;
  /** Allowlisted filter hint for `filter` intents. */
  filter?: CopilotFilter;
}

export interface CopilotAction {
  id: CatalogActionId;
  kind: ActionKind;
  targetModule?: CopilotModule;
  trigger?: TriggerKey;
  filter?: CopilotFilter;
}

export type CopilotDecisionStatus = "action" | "clarify" | "blocked" | "unknown";

export type CopilotSource = "local" | "provider" | "fallback";

export type CopilotBlockReason =
  | "unsafe-input"
  | "mutation-request"
  | "permission-denied"
  | "locked-period"
  | "unknown-action";

export interface CopilotDecision {
  status: CopilotDecisionStatus;
  intent: CopilotIntent;
  action?: CopilotAction;
  /** Human-readable, English fallback message (UI may localize by key). */
  message: string;
  /** i18n key the UI can translate; may be undefined for free-form help. */
  messageKey?: string;
  reason?: CopilotBlockReason;
  confidence: number;
  source: CopilotSource;
  /** Redacted input echo (safe to log / display). */
  redactedInput: string;
}

/** Strict shape the optional LLM provider must return. Nothing else is trusted. */
export interface CopilotModelOutput {
  actionId: CatalogActionId;
  confidence: number;
  filter?: CopilotFilter;
}

export const MAX_COPILOT_INPUT_CHARS = 500;

/** YYYY-MM validation (year 2000-2099, month 01-12). */
export function isValidPeriod(value: string): boolean {
  return /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
}

export function emptyContext(overrides: Partial<CopilotContext> = {}): CopilotContext {
  return {
    activeModule: overrides.activeModule ?? null,
    selectedPeriod: overrides.selectedPeriod ?? "2026-01",
    permissions: overrides.permissions ?? [],
    role: overrides.role,
    locale: overrides.locale,
    periodLocks: overrides.periodLocks ?? {},
  };
}
