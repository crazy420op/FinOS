import type { BusinessDate, Instant } from "../dates.js";
import type { BusinessId } from "../ids.js";
import type { Money } from "../money/index.js";

/** A bank account is both a ledger account and a statement-import target. */
export interface BankAccount {
  id: string;
  businessId: BusinessId;
  name: string;
  /** Account code in the chart of accounts (the ledger side). */
  ledgerAccountCode: string;
  accountNumberMasked: string;
  ifsc: string;
  active: boolean;
}

export interface StatementImport {
  id: string;
  businessId: BusinessId;
  bankAccountId: string;
  parserVersion: string;
  /** SHA-256 of the original bytes; re-importing the same content is a no-op. */
  contentHash: string;
  importedAt: Instant;
  rowCount: number;
}

export type StatementRowStatus = "UNMATCHED" | "MATCHED" | "EXCLUDED";

export type BankMatchTargetType =
  | "RECEIPT"
  | "SETTLEMENT"
  | "BILL_PAYMENT"
  | "JOURNAL";

/**
 * One bank movement, preserved exactly as imported. Matching never mutates the
 * source row: it records the target and moves the status to MATCHED.
 */
export interface StatementRow {
  id: string;
  businessId: BusinessId;
  importId: string;
  bankAccountId: string;
  seq: number;
  valueDate: BusinessDate;
  reference: string;
  /** Signed paise: deposit positive, withdrawal negative. */
  amount: Money;
  balance?: Money;
  status: StatementRowStatus;
  matchedTargetType?: BankMatchTargetType;
  matchedTargetId?: string;
  matchedAt?: Instant;
  excludeReason?: string;
}

export interface BankMatchSuggestion {
  rowId: string;
  targetType: BankMatchTargetType;
  targetId: string;
  targetDate: BusinessDate;
  targetAmount: Money;
  confidence: "EXACT_REFERENCE" | "AMOUNT_AND_DATE";
  reason: string;
}

export interface BankReconciliationSummary {
  bankAccountId: string;
  statementRows: number;
  matched: number;
  unmatched: number;
  excluded: number;
  /** Book movement total for the period. */
  bookMovement: Money;
  /** Imported statement movement total for the period. */
  statementMovement: Money;
  difference: Money;
  unmatchedRows: StatementRow[];
}
