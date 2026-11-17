// Server-side deterministic attention signals.
//
// Every signal is computed from an existing, authorised report read. No model
// output, no free text and no caller-supplied path enters this module. A
// failed read omits the signal and increments `checks.unavailable`; it never
// invents a conclusion.

import { Money } from "@finos/domain";
import type { PartyAging } from "@finos/domain";
import type { Workspace } from "@/lib/server/workspace";
import type {
  AttentionSignal,
  SignalFact,
  SignalFeed,
  SignalId,
} from "@/lib/ai/signals";
import { sortSignals } from "@/lib/ai/signals";
import { isNarratableSignal } from "@/lib/ai/narrationScaffold";
import { isReleaseEligible } from "@/lib/server/copilot/narrative";

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

const MONEY_EXCEPTION_KINDS: ReadonlySet<string> = new Set([
  "UNMATCHED_BANK_ROW",
  "UNALLOCATED_RECEIPT",
  "UNMATCHED_SETTLEMENT",
  "UNKNOWN_PAYOUT",
  "UNBALANCED_TRIAL_BALANCE",
]);

export function kolkataToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function isValidPeriod(period: string): boolean {
  return MONTH_RE.test(period);
}

export function monthEnd(period: string): string {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function displayDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function displayInstant(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function absMoney(value: Money): Money {
  return value.isNegative() ? value.negate() : value;
}

function countFact(label: string, value: number): SignalFact {
  return { label, value: String(value), kind: "count" };
}

function moneyFact(label: string, value: Money): SignalFact {
  return { label, value: `INR ${value.toDisplayString()}`, kind: "money" };
}

function stateFact(label: string, value: string): SignalFact {
  return { label, value, kind: "state" };
}

function dateFact(label: string, value: string): SignalFact {
  return { label, value, kind: "date" };
}

function textFact(label: string, value: string): SignalFact {
  return { label, value, kind: "text" };
}

/** Create freshness object with generatedAt/expiresAt timestamps. */
function createFreshness(maxAgeMinutes: number): AttentionSignal["freshness"] {
  const generatedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + maxAgeMinutes * 60 * 1000).toISOString();
  return { maxAgeMinutes, stale: false, generatedAt, expiresAt };
}

function overdueOf(rows: readonly PartyAging[]): { parties: number; amount: Money } {
  let parties = 0;
  let amount = Money.zero();
  for (const row of rows) {
    const overdue = row.buckets
      .filter((bucket) => bucket.label !== "current")
      .reduce((sum, bucket) => sum.add(bucket.amount), Money.zero());
    if (overdue.isPositive()) {
      parties += 1;
      amount = amount.add(overdue);
    }
  }
  return { parties, amount };
}

function receivables(workspace: Workspace, asOf: string): AttentionSignal | null {
  const { parties, amount } = overdueOf(
    workspace.services.reports.arAging(workspace.businessId, asOf),
  );
  if (parties === 0) return null;
  return {
    id: "receivables.overdue",
    severity: "attention",
    cadence: "chronic",
    period: "",
    asOf,
    facts: [countFact("partiesOverdue", parties), moneyFact("outstanding", amount)],
    source: {
      label: "receivables-aging",
      path: `/api/v1/reports/ar-aging?to=${asOf}`,
    },
    next: { actionId: "nav.collections", label: "Review collections" },
    freshness: createFreshness(240),
    acknowledgementKey: `receivables:${asOf}:${parties}:${amount.paise}`,
    amountPaise: amount.paise.toString(),
    narrationEligible: true,
  };
}

function payables(workspace: Workspace, asOf: string): AttentionSignal | null {
  const { parties, amount } = overdueOf(
    workspace.services.reports.apAging(workspace.businessId, asOf),
  );
  if (parties === 0) return null;
  return {
    id: "payables.due",
    severity: "attention",
    cadence: "chronic",
    period: "",
    asOf,
    facts: [countFact("partiesDue", parties), moneyFact("payable", amount)],
    source: {
      label: "payables-aging",
      path: `/api/v1/reports/ap-aging?to=${asOf}`,
    },
    next: { actionId: "nav.purchases", label: "Review purchases" },
    freshness: createFreshness(240),
    acknowledgementKey: `payables:${asOf}:${parties}:${amount.paise}`,
    amountPaise: amount.paise.toString(),
    narrationEligible: true,
  };
}

function unmatchedMoney(workspace: Workspace, asOf: string): AttentionSignal | null {
  const rows = workspace.services.reports
    .reconciliationExceptions(workspace.businessId, asOf)
    .filter((row) => MONEY_EXCEPTION_KINDS.has(row.kind));
  if (rows.length === 0) return null;

  let amount = Money.zero();
  let unknownPayouts = 0;
  let unbalanced = 0;
  for (const row of rows) {
    if (row.amount) amount = amount.add(row.amount);
    if (row.kind === "UNKNOWN_PAYOUT") unknownPayouts += 1;
    if (row.kind === "UNBALANCED_TRIAL_BALANCE") unbalanced += 1;
  }

  const facts: SignalFact[] = [countFact("itemsToReview", rows.length)];
  if (amount.isPositive()) facts.push(moneyFact("unmatchedAmount", amount));
  if (unknownPayouts > 0) facts.push(countFact("unknownPayouts", unknownPayouts));
  if (unbalanced > 0) facts.push(countFact("ledgerImbalances", unbalanced));

  return {
    id: "money.unmatched",
    severity: unknownPayouts > 0 || unbalanced > 0 ? "critical" : "attention",
    cadence: "event",
    period: "",
    asOf,
    facts: facts.slice(0, 4),
    source: {
      label: "reconciliation-exceptions",
      path: `/api/v1/reports/exceptions?to=${asOf}`,
    },
    next: { actionId: "nav.collections", label: "Review reconciliation" },
    freshness: createFreshness(240),
    acknowledgementKey: `money:${asOf}:${rows.length}:${amount.paise}:${unknownPayouts}:${unbalanced}`,
    amountPaise: amount.paise.toString(),
    narrationEligible: true,
  };
}

function gstReadiness(
  workspace: Workspace,
  period: string,
  from: string,
  asOf: string,
): AttentionSignal | null {
  const summary = workspace.services.gst.gstr3b(workspace.businessId, from, asOf);
  const variance = absMoney(summary.reconciliation.outputVariance)
    .add(absMoney(summary.reconciliation.inputVariance));
  const unresolved = summary.unresolved.length;
  const missingHsn = (workspace.store.listInvoices ? workspace.store.listInvoices(workspace.businessId) : [])
    .filter(
      (invoice) =>
        invoice.status === "POSTED" &&
        invoice.invoiceDate >= from &&
        invoice.invoiceDate <= asOf &&
        invoice.lines.some((line) => line.hsn.trim().length === 0),
    ).length;

  // Server-owned invoice evidence availability grounded in purchase documents
  const postedBills = (workspace.store.listBills ? workspace.store.listBills(workspace.businessId) : [])
    .filter(
      (bill) =>
        bill.status === "POSTED" &&
        bill.billDate >= from &&
        bill.billDate <= asOf,
    );
  const billsWithoutEvidence = postedBills.filter(
    (b) => !b.supplierRef || b.supplierRef.trim().length === 0,
  ).length;

  const inputTax = summary.inputTax ?? Money.zero();
  const hasRecordedInputTaxWithoutEvidence = inputTax.isPositive() && (billsWithoutEvidence > 0 || postedBills.length === 0);

  if (variance.isZero() && unresolved === 0 && missingHsn === 0 && !hasRecordedInputTaxWithoutEvidence) return null;

  const facts: SignalFact[] = [];
  if (hasRecordedInputTaxWithoutEvidence) {
    facts.push(moneyFact("recordedInputTax", inputTax));
    facts.push(textFact("invoiceEvidence", "evidence not on file"));
  }
  if (!variance.isZero()) facts.push(moneyFact("controlVariance", variance));
  if (unresolved > 0) facts.push(countFact("unresolvedFacts", unresolved));
  if (missingHsn > 0) facts.push(countFact("missingHsn", missingHsn));

  const amountPaise = !variance.isZero()
    ? variance.paise.toString()
    : inputTax.isPositive()
      ? inputTax.paise.toString()
      : undefined;

  return {
    id: "gst.readiness",
    severity: "attention",
    cadence: "chronic",
    period,
    asOf,
    facts: facts.slice(0, 4),
    source: {
      label: "gst-preparation",
      path: `/api/v1/gst?kind=gstr3b&from=${from}&to=${asOf}`,
    },
    next: { actionId: "nav.gst", label: "Open GST workpaper" },
    freshness: createFreshness(240),
    acknowledgementKey: `gst:${period}:${variance.paise}:${unresolved}:${missingHsn}:${inputTax.paise}:${billsWithoutEvidence}`,
    amountPaise,
    narrationEligible: false, // GST readiness NEVER narrated
  };
}

function lowStock(workspace: Workspace, asOf: string): AttentionSignal | null {
  const items = new Map(
    workspace.store
      .listItems(workspace.businessId)
      .map((item) => [item.id, item] as const),
  );
  const quantities = new Map<string, number>();
  for (const row of workspace.services.reports.stockReport(workspace.businessId)) {
    quantities.set(row.itemId, (quantities.get(row.itemId) ?? 0) + Number(row.quantity));
  }

  let low = 0;
  let out = 0;
  for (const [itemId, quantity] of quantities) {
    const item = items.get(itemId);
    if (!item || !item.active || item.reorderLevel <= 0) continue;
    if (quantity <= item.reorderLevel) {
      low += 1;
      if (quantity <= 0) out += 1;
    }
  }
  if (low === 0) return null;

  const facts: SignalFact[] = [countFact("itemsLow", low)];
  if (out > 0) facts.push(countFact("itemsOut", out));

  return {
    id: "stock.low",
    severity: out > 0 ? "attention" : "info",
    cadence: "chronic",
    period: "",
    asOf,
    facts,
    source: { label: "stock-report", path: "/api/v1/inventory/stock" },
    next: { actionId: "nav.inventory", label: "Review stock" },
    freshness: createFreshness(240),
    acknowledgementKey: `stock:${asOf}:${low}:${out}`,
    narrationEligible: true,
  };
}

function closedPeriod(workspace: Workspace, period: string, asOf: string): AttentionSignal | null {
  const record = workspace.store
    .listPeriods(workspace.businessId)
    .find((candidate) => candidate.periodKey === period);
  if (!record || record.status !== "CLOSED") return null;

  const facts: SignalFact[] = [stateFact("status", "Locked")];
  if (record.closedAt) facts.push(dateFact("closedOn", displayInstant(record.closedAt)));

  return {
    id: "period.close",
    severity: "info",
    cadence: "chronic",
    period,
    asOf,
    facts,
    source: { label: "periods", path: "/api/v1/periods" },
    next: { actionId: "nav.accounting", label: "Review periods" },
    freshness: createFreshness(240),
    acknowledgementKey: `period:${period}:closed:${record.closedAt ?? ""}`,
    narrationEligible: true,
  };
}

/**
 * Build the feed for one business and accounting period.
 *
 * `today` is an Asia/Kolkata business date (`YYYY-MM-DD`). Past periods are read
 * as of their month end; the current month is read as of today.
 */
export function buildAttentionSignals(
  workspace: Workspace,
  period: string,
  today: string = kolkataToday(),
): SignalFeed {
  if (!isValidPeriod(period)) throw new Error("period must be YYYY-MM");
  if (period > today.slice(0, 7)) throw new Error("period cannot be in the future");

  const from = `${period}-01`;
  const end = monthEnd(period);
  const asOf = end < today ? end : today;

  const builders: Array<[SignalId, () => AttentionSignal | null]> = [
    ["receivables.overdue", () => receivables(workspace, asOf)],
    ["money.unmatched", () => unmatchedMoney(workspace, asOf)],
    ["gst.readiness", () => gstReadiness(workspace, period, from, asOf)],
    ["stock.low", () => lowStock(workspace, asOf)],
    ["payables.due", () => payables(workspace, asOf)],
    ["period.close", () => closedPeriod(workspace, period, asOf)],
  ];

  const signals: AttentionSignal[] = [];
  const unavailable: SignalId[] = [];
  for (const [id, build] of builders) {
    try {
      const signal = build();
      if (signal) signals.push({ ...signal, period: period });
    } catch {
      unavailable.push(id);
    }
  }

  const sortedSignals = sortSignals(signals);
  
  // Determine narration availability based on release eligibility and consent
  // Note: actual consent check happens in the route; here we just signal capability
  const narrationAvailable = isReleaseEligible();

  const feedGeneratedAt = new Date().toISOString();
  const feedExpiresAt = new Date(Date.now() + 240 * 60 * 1000).toISOString(); // 4 hours

  return {
    period,
    asOf,
    generatedAt: feedGeneratedAt,
    expiresAt: feedExpiresAt,
    signals: sortedSignals,
    checks: { total: builders.length, ran: builders.length - unavailable.length, unavailable },
    capabilities: { narrationAvailable },
  };
}