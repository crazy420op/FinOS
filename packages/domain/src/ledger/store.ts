import type { Account, AccountingPeriod, Journal, JournalSource, PostingInstruction } from "./types.js";
import type { BusinessId, JournalId, AccountCode } from "../ids.js";
import type { BusinessDate } from "../dates.js";
import type { Money } from "../money/index.js";

/**
 * Persistence port for the ledger. The in-memory implementation is used for
 * tests; a PostgreSQL implementation lives in `packages/database`. The store
 * must enforce same-tenant references, immutability of posted journals and
 * source/action financial uniqueness at the commit boundary.
 */
export interface LedgerStore {
  listAccounts(businessId: BusinessId): Account[];
  getAccount(businessId: BusinessId, code: AccountCode): Account | undefined;

  getPeriod(businessId: BusinessId, periodKey: string): AccountingPeriod | undefined;
  upsertPeriod(period: AccountingPeriod): void;
  isPeriodClosed(businessId: BusinessId, periodKey: string): boolean;

  getJournal(businessId: BusinessId, id: JournalId): Journal | undefined;
  listJournals(businessId: BusinessId): Journal[];
  listJournalLines(businessId: BusinessId): JournalLineView[];
  hasPostedSource(businessId: BusinessId, source: JournalSource): boolean;
  /** Atomically persist a new journal (throws on uniqueness/immutability conflict). */
  insertJournal(journal: Journal): void;

  begin(): void;
  commit(): void;
  rollback(): void;
}

export interface JournalLineView {
  journalId: JournalId;
  account: AccountCode;
  partyId?: string;
  debit: Money;
  credit: Money;
  effectiveDate: BusinessDate;
  periodKey: string;
  description?: string;
}
