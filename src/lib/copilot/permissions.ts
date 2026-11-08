// Copilot permission mapping — mirrors `src/lib/server/auth.ts` `Permission`.
//
// This module is intentionally self-contained (no server imports) so the
// client resolver can filter the catalog without pulling auth/DB code into
// the bundle. The strings below are the same strings used server-side in
// `Permission`; if `auth.ts` adds a permission, add it here too.

import type { CatalogActionId } from "./types";

/** Mirrors `Permission` in `src/lib/server/auth.ts` (do not rename). */
export type CopilotPermission =
  | "dashboard.view"
  | "sales.view"
  | "sales.draft"
  | "sales.post"
  | "sales.credit"
  | "purchases.view"
  | "purchases.post"
  | "purchases.pay"
  | "purchases.return"
  | "collect.view"
  | "collect.record"
  | "collect.allocate"
  | "collect.settle"
  | "bank.view"
  | "bank.reconcile"
  | "reports.view"
  | "gst.view"
  | "gst.prepare"
  | "imports.view"
  | "imports.commit"
  | "parties.manage"
  | "items.manage"
  | "journals.manage"
  | "periods.manage"
  | "settings.view"
  | "settings.manage"
  | "audit.view";

export const KNOWN_PERMISSIONS: readonly CopilotPermission[] = [
  "dashboard.view",
  "sales.view",
  "sales.draft",
  "sales.post",
  "sales.credit",
  "purchases.view",
  "purchases.post",
  "purchases.pay",
  "purchases.return",
  "collect.view",
  "collect.record",
  "collect.allocate",
  "collect.settle",
  "bank.view",
  "bank.reconcile",
  "reports.view",
  "gst.view",
  "gst.prepare",
  "imports.view",
  "imports.commit",
  "parties.manage",
  "items.manage",
  "journals.manage",
  "periods.manage",
  "settings.view",
  "settings.manage",
  "audit.view",
];

const KNOWN = new Set<string>(KNOWN_PERMISSIONS);

/** True iff `value` is a recognised permission string. */
export function isKnownPermission(value: string): boolean {
  return KNOWN.has(value);
}

/**
 * Required permissions per action id. `[]` = any authenticated session.
 * Non-empty means the caller holds AT LEAST ONE of the listed permissions
 * (ANY-of), matching the way the server checks single permissions per route.
 * This table is the single source of truth; `catalog.ts` re-exports it.
 */
export const ACTION_PERMISSIONS: Readonly<Record<CatalogActionId, readonly CopilotPermission[]>> = {
  "nav.dashboard": ["dashboard.view"],
  "nav.sales": ["sales.view"],
  "nav.purchases": ["purchases.view"],
  "nav.inventory": ["items.manage", "imports.view"],
  "nav.parties": ["parties.manage"],
  "nav.collections": ["collect.view"],
  "nav.accounting": ["journals.manage"],
  "nav.gst": ["gst.view"],
  "nav.reports": ["reports.view"],
  "nav.operations": ["audit.view", "settings.view"],
  "act.newInvoice": ["sales.draft"],
  "act.newBill": ["purchases.post"],
  "act.newReceipt": ["collect.record"],
  "act.newPayment": ["purchases.pay"],
  "act.newParty": ["parties.manage"],
  "act.newItem": ["items.manage"],
  "act.newJournal": ["journals.manage"],
  "exp.tally": ["reports.view"],
  "exp.gstr1": ["gst.view"],
  "exp.gstr3b": ["gst.view"],
  "exp.irn": ["sales.post", "gst.prepare"],
  "exp.upi": ["collect.view"],
  "help.shortcuts": [],
  "help.settings": ["settings.view"],
  "help.api": ["audit.view", "settings.view"],
  "help.lang": [],
  "explain.ledgerBalance": ["journals.manage", "reports.view"],
  "explain.outstanding": ["sales.view", "collect.view"],
  "explain.tax": ["gst.view", "reports.view"],
  "explain.lockedPeriod": ["periods.manage", "audit.view", "settings.view"],
  "explain.gst": ["gst.view"],
  "filter.invoices.overdue": ["sales.view"],
  "filter.invoices.unpaid": ["sales.view"],
  "filter.parties.customers": ["parties.manage"],
  "filter.items.lowStock": ["items.manage", "imports.view"],
};

/**
 * Can the caller execute this catalog action? Unknown ids fail closed.
 * Permission checks are always re-applied to provider/model output — the
 * model can never expand the caller's rights.
 */
export function canExecuteAction(
  callerPermissions: readonly string[],
  actionId: CatalogActionId,
): boolean {
  const required = ACTION_PERMISSIONS[actionId];
  if (!required) return false;
  if (required.length === 0) return true;
  const held = new Set(callerPermissions);
  return required.some((p) => held.has(p));
}

/** Human-readable denial; never echoes the requested id verbatim to logs. */
export function permissionDeniedMessage(_actionId: CatalogActionId): string {
  return `Your role does not have permission for that action. Ask an owner or accountant to help.`;
}
