// Server-computed read-only explanation builders.
//
// Pure functions over already-aggregated numbers (no DB, no I/O, no user
// text echoed) so the copilot can explain balances without an LLM and
// without PII. The UI passes in numbers computed from the workspace snapshot;
// every function returns the same output for the same input (deterministic).

export interface Explanation {
  title: string;
  summary: string;
  bullets: string[];
  /** Always present: reminds the reader no data was changed. */
  footnote: string;
}

const FOOTNOTE = "Computed read-only from ledger aggregates. No data was changed.";

function inr(paise: number): string {
  const n = Number(paise) / 100;
  if (!Number.isFinite(n)) return "₹0.00";
  return `₹${n.toFixed(2)}`;
}

// ---- Ledger balance ----

export interface LedgerSummaryInput {
  accountCode: string;
  accountName?: string;
  totalDebitPaise: number;
  totalCreditPaise: number;
  lineCount: number;
}

export function explainLedgerBalance(input: LedgerSummaryInput): Explanation {
  const balance = Number(input.totalDebitPaise) - Number(input.totalCreditPaise);
  const label = input.accountName ? `${input.accountCode} — ${input.accountName}` : input.accountCode;
  return {
    title: `Ledger balance: ${label}`,
    summary: `Balance is ${inr(balance)} (debits minus credits) in account ${input.accountCode}.`,
    bullets: [
      `Total debits: ${inr(input.totalDebitPaise)}`,
      `Total credits: ${inr(input.totalCreditPaise)}`,
      `Journal lines included: ${input.lineCount}`,
      "Opening balances are posted as journal entries, so they are already included in debits/credits.",
    ],
    footnote: FOOTNOTE,
  };
}

// ---- Outstanding receivables ----

export interface OutstandingSummaryInput {
  invoiceCount: number;
  overdueCount: number;
  totalOutstandingPaise: number;
  totalPaidPaise: number;
}

export function explainOutstanding(input: OutstandingSummaryInput): Explanation {
  return {
    title: "Outstanding receivables",
    summary: `${inr(input.totalOutstandingPaise)} outstanding across ${input.invoiceCount} invoices (${input.overdueCount} overdue).`,
    bullets: [
      `Total invoiced and still unpaid: ${inr(input.totalOutstandingPaise)}`,
      `Total already collected: ${inr(input.totalPaidPaise)}`,
      `Overdue invoices need a reminder or a receipt — open Collections to record one.`,
    ],
    footnote: FOOTNOTE,
  };
}

// ---- Tax summary ----

export interface TaxSummaryInput {
  period: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

export function explainTax(input: TaxSummaryInput): Explanation {
  const totalTax = Number(input.cgstPaise) + Number(input.sgstPaise) + Number(input.igstPaise);
  return {
    title: `Tax summary for ${input.period}`,
    summary: `For ${input.period}: taxable ${inr(input.taxablePaise)} with tax ${inr(totalTax)} (CGST + SGST for intra-state, IGST for inter-state).`,
    bullets: [
      `Taxable value: ${inr(input.taxablePaise)}`,
      `CGST: ${inr(input.cgstPaise)} · SGST: ${inr(input.sgstPaise)} · IGST: ${inr(input.igstPaise)}`,
      "CGST + SGST apply when supplier and buyer are in the same state; IGST applies across states.",
    ],
    footnote: FOOTNOTE,
  };
}

// ---- Locked period ----

export interface LockedPeriodInput {
  period: string;
  locked: boolean;
  lockedAt?: string;
  reason?: string;
}

export function explainLockedPeriod(input: LockedPeriodInput): Explanation {
  if (!input.locked) {
    return {
      title: `Period ${input.period} is open`,
      summary: `Documents can be created and posted in ${input.period}.`,
      bullets: ["New invoices, bills, receipts and journals will use the selected period."],
      footnote: FOOTNOTE,
    };
  }
  const reason = input.reason ? ` Reason: ${input.reason}.` : "";
  return {
    title: `Period ${input.period} is locked`,
    summary: `Entries in ${input.period} cannot be created or changed while the period is locked.${reason}`,
    bullets: [
      "Locked periods are read-only to protect the audit trail.",
      "Switch the selected period to an unlocked month to create documents, or ask an owner to unlock this period.",
      "Reports for a locked period remain available and unchanged.",
    ],
    footnote: FOOTNOTE,
  };
}

// ---- GST readiness ----

export interface GstReadinessInput {
  period: string;
  invoiceCount: number;
  billCount: number;
  gstr1Ready: boolean;
  gstr3bReady: boolean;
}

export function explainGst(input: GstReadinessInput): Explanation {
  return {
    title: `GST filing readiness for ${input.period}`,
    summary: `GSTR-1 ${input.gstr1Ready ? "export is ready" : "is not ready yet"} and GSTR-3B ${input.gstr3bReady ? "export is ready" : "is not ready yet"} for ${input.period}.`,
    bullets: [
      `Posted invoices in period: ${input.invoiceCount}`,
      `Posted bills in period: ${input.billCount}`,
      "Exports are read-only summaries of posted documents; filing itself happens on the GST portal.",
    ],
    footnote: FOOTNOTE,
  };
}

/** Dispatch to the pure builders above (used by the API route). */
export function buildExplanation(
  kind: "ledgerBalance" | "outstanding" | "tax" | "lockedPeriod" | "gst",
  input: LedgerSummaryInput | OutstandingSummaryInput | TaxSummaryInput | LockedPeriodInput | GstReadinessInput,
): Explanation {
  switch (kind) {
    case "ledgerBalance":
      return explainLedgerBalance(input as LedgerSummaryInput);
    case "outstanding":
      return explainOutstanding(input as OutstandingSummaryInput);
    case "tax":
      return explainTax(input as TaxSummaryInput);
    case "lockedPeriod":
      return explainLockedPeriod(input as LockedPeriodInput);
    case "gst":
      return explainGst(input as GstReadinessInput);
  }
}
