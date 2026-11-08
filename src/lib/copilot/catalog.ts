// Closed copilot action catalog — the ONLY executable actions.
//
// IDs match `CommandPalette.tsx` ids where they overlap so the UI wiring is
// a 1:1 map (see `help` / `exp` / `act` / `nav` prefixes). The copilot can
// only (a) navigate modules, (b) open an existing create dialog, (c) apply a
// read-only list filter, (d) navigate to an export, (e) open help, or (f)
// show a server-computed read-only explanation. There is deliberately no
// mutation id (no delete/post/approve/cancel/lock/...); any such string is
// rejected by `isCatalogActionId` and by the provider validator.

import type { ActionKind, CatalogActionId, CopilotModule, TriggerKey } from "./types";
import { ACTION_PERMISSIONS, type CopilotPermission } from "./permissions";

export interface CatalogEntry {
  id: CatalogActionId;
  kind: ActionKind;
  /** i18n key (en dict in `../i18n.ts`) for the human label, if any. */
  labelKey?: string;
  targetModule?: CopilotModule;
  trigger?: TriggerKey;
  /** Exact phrases (lower-cased) matched deterministically. */
  phrases: readonly string[];
  /** Single-token / short keywords matched deterministically. */
  keywords: readonly string[];
  /** ANY-of permission strings required (see permissions.ts). */
  requiredPermissions: readonly CopilotPermission[];
  /**
   * True when the action writes/creates in the selected period. Blocked
   * (read-only explanation offered) while that period is locked.
   */
  periodSensitive: boolean;
  description: string;
}

const e = (
  id: CatalogActionId,
  kind: ActionKind,
  targetModule: CopilotModule | undefined,
  trigger: TriggerKey | undefined,
  labelKey: string | undefined,
  phrases: readonly string[],
  keywords: readonly string[],
  periodSensitive: boolean,
  description: string,
): CatalogEntry => ({
  id,
  kind,
  targetModule,
  trigger,
  labelKey,
  phrases,
  keywords,
  requiredPermissions: ACTION_PERMISSIONS[id],
  periodSensitive,
  description,
});

/**
 * The closed allowlist. Shallow-frozen; lookup is by `id`.
 * Keep phrases/keywords lower-cased — the resolver normalizes input.
 */
export const ACTION_CATALOG: readonly CatalogEntry[] = Object.freeze([
  // ---- Navigation (mirrors CommandPalette §navigation) ----
  e("nav.dashboard", "navigate", "dashboard", undefined, "nav.dashboard",
    ["go to dashboard", "open dashboard", "show dashboard", "home"],
    ["dashboard", "overview", "home"], false, "Navigate to Dashboard."),
  e("nav.sales", "navigate", "sales", undefined, "nav.sales",
    ["go to sales", "open sales", "show sales", "sales module"],
    ["sales", "invoice", "invoices", "billing"], false, "Navigate to Sales."),
  e("nav.purchases", "navigate", "purchases", undefined, "nav.purchases",
    ["go to purchases", "open purchases", "show purchases", "purchases module"],
    ["purchases", "purchase", "bills", "bill"], false, "Navigate to Purchases."),
  e("nav.inventory", "navigate", "inventory", undefined, "nav.inventory",
    ["go to inventory", "open inventory", "show inventory", "stock module"],
    ["inventory", "stock", "items", "item", "godown"], false, "Navigate to Inventory."),
  e("nav.parties", "navigate", "parties", undefined, "nav.parties",
    ["go to parties", "open parties", "show parties", "customers and suppliers"],
    ["parties", "party", "customers", "customer", "suppliers", "supplier", "clients"], false,
    "Navigate to Parties."),
  e("nav.collections", "navigate", "collections", undefined, "nav.collections",
    ["go to collections", "open collections", "show collections", "payments received"],
    ["collections", "collections module", "receipts", "receipt", "payments"], false,
    "Navigate to Collections."),
  e("nav.accounting", "navigate", "accounting", undefined, "nav.accounting",
    ["go to accounting", "open accounting", "show accounting", "books", "ledger"],
    ["accounting", "accounts", "ledger", "journals", "journal", "books"], false,
    "Navigate to Accounting."),
  e("nav.gst", "navigate", "gst", undefined, "nav.gst",
    ["go to gst", "open gst", "show gst", "gst module", "tax filing"],
    ["gst", "gstr", "tax", "filing"], false, "Navigate to GST."),
  e("nav.reports", "navigate", "reports", undefined, "nav.reports",
    ["go to reports", "open reports", "show reports", "profit and loss", "trial balance", "balance sheet"],
    ["reports", "report", "trial", "balance", "profit", "loss"], false, "Navigate to Reports."),
  e("nav.operations", "navigate", "operations", undefined, "nav.operations",
    ["go to operations", "open operations", "show operations"],
    ["operations", "operations module", "audit"], false, "Navigate to Operations."),

  // ---- Open existing create dialogs (mirrors CommandPalette §actions + page.tsx) ----
  e("act.newInvoice", "open-dialog", "sales", "newInvoice", "action.newInvoice",
    ["new invoice", "create invoice", "add invoice", "draft invoice"],
    ["invoice", "invoicing"], true, "Open the New Invoice dialog (no data saved yet)."),
  e("act.newBill", "open-dialog", "purchases", "newBill", "action.newBill",
    ["new bill", "create bill", "add bill", "purchase bill"],
    ["bill"], true, "Open the New Bill dialog (no data saved yet)."),
  e("act.newReceipt", "open-dialog", "collections", "newReceipt", "action.newReceipt",
    ["record receipt", "new receipt", "add receipt", "log receipt", "receipt from customer"],
    ["receipt"], true, "Open the Record Receipt dialog."),
  e("act.newPayment", "open-dialog", "collections", "newPayment", "action.newPayment",
    ["record payment", "new payment", "add payment", "pay supplier", "payment to supplier"],
    ["payment"], true, "Open the Record Payment dialog."),
  e("act.newParty", "open-dialog", "parties", "newParty", "action.newParty",
    ["new party", "create party", "add party", "new customer", "new supplier", "add customer"],
    ["party", "customer", "supplier"], true, "Open the New Party dialog."),
  e("act.newItem", "open-dialog", "inventory", "newItem", "action.newItem",
    ["new item", "create item", "add item", "new product", "add product"],
    ["item", "product"], true, "Open the New Item dialog."),
  e("act.newJournal", "open-dialog", "accounting", "newJournal", "action.newJournal",
    ["new journal", "new journal entry", "create journal", "add journal", "journal entry"],
    ["journal"], true, "Open the New Journal dialog (no entry posted yet)."),

  // ---- Export / compliance navigation (mirrors CommandPalette §export) ----
  e("exp.tally", "export", "accounting", undefined, "action.exportTally",
    ["export tally", "tally export", "export to tally"],
    ["tally"], false, "Navigate to the Tally export for Accounting."),
  e("exp.gstr1", "export", "gst", undefined, "action.exportGstr1",
    ["export gstr-1", "export gstr1", "gstr-1 export", "gstr1 json"],
    ["gstr1", "gstr-1"], false, "Navigate to the GSTR-1 export for GST."),
  e("exp.gstr3b", "export", "gst", undefined, "action.exportGstr3b",
    ["export gstr-3b", "export gstr3b", "gstr-3b export", "gstr3b json"],
    ["gstr3b", "gstr-3b"], false, "Navigate to the GSTR-3B export for GST."),
  e("exp.irn", "export", "sales", undefined, "action.generateIrn",
    ["generate irn", "e-invoice", "einvoice", "irn generate"],
    ["irn", "e-invoice", "einvoice"], false, "Navigate to Sales to generate an IRN (e-invoice)."),
  e("exp.upi", "export", "collections", undefined, "action.generateUpiLink",
    ["generate upi link", "upi link", "upi payment link", "payment link"],
    ["upi"], false, "Navigate to Collections to generate a UPI link."),

  // ---- Help / system (mirrors CommandPalette §help) ----
  e("help.shortcuts", "help", undefined, undefined, "kbd.shortcuts",
    ["show shortcuts", "keyboard shortcuts", "shortcuts", "help shortcuts"],
    ["shortcuts", "keyboard", "help"], false, "Open keyboard shortcuts help."),
  e("help.settings", "help", "settings", undefined, "nav.settings",
    ["open settings", "go to settings", "settings"],
    ["settings"], false, "Open Settings."),
  e("help.api", "help", undefined, undefined, "nav.api",
    ["developer api", "api docs", "api keys", "rest api"],
    ["api", "developer"], false, "Open developer API docs."),
  e("help.lang", "help", undefined, undefined, undefined,
    ["switch language", "change language", "language"],
    ["language", "hindi", "tamil", "marathi"], false, "Switch display language."),

  // ---- Read-only explanations (server-computed, see server/copilot/explain.ts) ----
  e("explain.ledgerBalance", "explain", "accounting", undefined, undefined,
    ["why is my balance", "explain ledger balance", "explain balance", "how is balance calculated", "account balance"],
    ["ledger", "balance", "explain"], false, "Explain how a ledger balance is computed (read-only)."),
  e("explain.outstanding", "explain", "collections", undefined, undefined,
    ["why do i owe", "explain outstanding", "explain receivables", "what is outstanding", "how much is owed"],
    ["outstanding", "receivable", "receivables", "owed"], false, "Explain outstanding receivables (read-only)."),
  e("explain.tax", "explain", "gst", undefined, undefined,
    ["explain tax", "what is cgst", "what is sgst", "what is igst", "how is tax calculated", "explain gst"],
    ["cgst", "sgst", "igst", "taxable"], false, "Explain CGST/SGST/IGST for the period (read-only)."),
  e("explain.lockedPeriod", "explain", "accounting", undefined, undefined,
    ["why is period locked", "period locked", "why is it locked", "locked period", "what is a period lock"],
    ["locked", "lock"], false, "Explain period locks (read-only)."),
  e("explain.gst", "explain", "gst", undefined, undefined,
    ["explain gst filing", "gst readiness", "what is gstr-1", "what is gstr-3b", "explain gstr"],
    ["readiness", "filing"], false, "Explain GST filing readiness (read-only)."),

  // ---- Read-only list filters (navigation + filter descriptor) ----
  e("filter.invoices.overdue", "filter", "sales", undefined, undefined,
    ["overdue invoices", "show overdue", "overdue bills", "late invoices"],
    ["overdue", "late"], false, "Show overdue invoices (read-only filter)."),
  e("filter.invoices.unpaid", "filter", "sales", undefined, undefined,
    ["unpaid invoices", "show unpaid", "unpaid bills", "pending invoices"],
    ["unpaid", "pending"], false, "Show unpaid invoices (read-only filter)."),
  e("filter.parties.customers", "filter", "parties", undefined, undefined,
    ["show customers", "list customers", "customers only"],
    ["customers"], false, "Show customers only (read-only filter)."),
  e("filter.items.lowStock", "filter", "inventory", undefined, undefined,
    ["low stock", "show low stock", "out of stock", "reorder items", "low inventory"],
    ["lowstock", "low-stock"], false, "Show low-stock items (read-only filter)."),
]);

export const CATALOG_IDS: readonly CatalogActionId[] = Object.freeze(
  ACTION_CATALOG.map((c) => c.id),
);

const BY_ID = new Map<CatalogActionId, CatalogEntry>(ACTION_CATALOG.map((c) => [c.id, c]));

/** Allowlist membership — the only gate before any action runs. */
export function isCatalogActionId(value: unknown): value is CatalogActionId {
  return typeof value === "string" && BY_ID.has(value as CatalogActionId);
}

export function getCatalogEntry(id: CatalogActionId): CatalogEntry | undefined {
  return BY_ID.get(id);
}

export function catalogByKind(kind: ActionKind): CatalogEntry[] {
  return ACTION_CATALOG.filter((c) => c.kind === kind);
}

/** Mutation-looking ids are always rejected; the catalog has none. */
export function isMutationActionId(value: string): boolean {
  if (isCatalogActionId(value)) return false;
  return /(mutat|delete|remove|post|approve|reject|cancel|lock|unlock|edit|update|void|reverse|settle|allocate|pay|settl|insert|drop|exec|sql|shell|command)/i.test(value);
}
