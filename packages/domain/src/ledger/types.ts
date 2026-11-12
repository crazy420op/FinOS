import type { Money } from "../money/index.js";
import type { BusinessDate, Instant } from "../dates.js";
import type { BusinessId, AccountCode, JournalId, PartyId } from "../ids.js";

export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";

/** Accounts with a mandatory subledger relationship. */
export type ControlAccount =
  | "CASH"
  | "BANK"
  | "RECEIVABLES"
  | "PAYABLES"
  | "UNALLOCATED_RECEIPTS"
  | "CUSTOMER_ADVANCES"
  | "INVENTORY"
  | "COGS"
  | "SALES"
  | "INPUT_GST"
  | "OUTPUT_GST"
  | "PROVIDER_CLEARING"
  | "ROUNDING"
  | "OPENING_EQUITY"
  | "EXPENSES"
  | null;

export interface Account {
  businessId: BusinessId;
  code: AccountCode;
  name: string;
  type: AccountType;
  control: ControlAccount;
  /** The balance side the account normally carries. */
  normalSide: "DEBIT" | "CREDIT";
  active: boolean;
  /** Optional bank/provider detail for cash/bank/clearing accounts. */
  meta?: { bankAccountId?: string; providerAccountId?: string };
}

export type JournalSourceKind =
  | "INVOICE"
  | "CREDIT_NOTE"
  | "BILL"
  | "PURCHASE_RETURN"
  | "SUPPLIER_ADJUSTMENT"
  | "RECEIPT"
  | "SETTLEMENT"
  | "PAYOUT"
  | "STOCK_MOVEMENT"
  | "OPENING_BALANCE"
  | "JOURNAL_ADJUSTMENT"
  | "ALLOCATION"
  | "REFUND"
  | "REVERSAL";

export interface JournalSource {
  kind: JournalSourceKind;
  id: string;
  /** Distinguishes the financial effect produced by the same source id. */
  action: string;
}

export interface JournalLine {
  account: AccountCode;
  debit: Money;
  credit: Money;
  partyId?: PartyId;
  description?: string;
}

export interface Journal {
  id: JournalId;
  businessId: BusinessId;
  source: JournalSource;
  effectiveDate: BusinessDate;
  periodKey: string;
  reversalOf?: JournalId;
  description: string;
  lines: JournalLine[];
  createdAt: Instant;
  createdBy?: string;
}

export interface PostingInstruction {
  businessId: BusinessId;
  source: JournalSource;
  effectiveDate: BusinessDate;
  description: string;
  lines: JournalLine[];
  createdBy?: string;
  /** When true, post only if this source/action has not already posted.
   * Request-payload identity is enforced separately at the command boundary. */
  idempotent?: boolean;
}

export interface AccountingPeriod {
  businessId: BusinessId;
  periodKey: string; // "YYYY-MM"
  financialYear: string; // "FY26-27"
  status: "OPEN" | "CLOSED";
  closedAt?: Instant;
  closedBy?: string;
  closeReason?: string;
}

export const DEBIT_SIDE_TYPES: ReadonlySet<AccountType> = new Set<AccountType>([
  "ASSET",
  "EXPENSE",
]);
export const CREDIT_SIDE_TYPES: ReadonlySet<AccountType> = new Set<AccountType>([
  "LIABILITY",
  "EQUITY",
  "INCOME",
]);
