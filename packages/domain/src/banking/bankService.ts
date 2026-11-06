import type { BusinessDate, Instant } from "../dates.js";
import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { Money } from "../money/index.js";
import { Money as MoneyValue } from "../money/index.js";
import type { AuditStore } from "../port/audit.js";
import { newAuditEvent } from "../port/audit.js";
import type { PaymentStore } from "../payments/store.js";
import type { PurchasingStore } from "../purchasing/store.js";
import type { LedgerStore } from "../ledger/store.js";
import type { BusinessId } from "../ids.js";
import type { BankingStore } from "./store.js";
import type {
  BankAccount,
  BankMatchSuggestion,
  BankMatchTargetType,
  BankReconciliationSummary,
  StatementImport,
  StatementRow,
} from "./types.js";

export interface BankStatementInputRow {
  valueDate: BusinessDate;
  reference: string;
  /** Signed paise: deposit positive, withdrawal negative. */
  amount: Money;
  balance?: Money;
}

export interface BankingDeps {
  store: BankingStore & PaymentStore & PurchasingStore & AuditStore & LedgerStore;
  ledger: LedgerStore;
  clock: { now(): Instant };
}

/**
 * Bank statement import and reconciliation. A statement row is source
 * evidence, never a ledger posting; matching links it to an already-posted
 * book movement. Ambiguous rows stay UNMATCHED.
 */
export class BankReconciliationService {
  constructor(private readonly deps: BankingDeps) {}

  createBankAccount(input: {
    businessId: BusinessId;
    name: string;
    ledgerAccountCode: string;
    accountNumberMasked: string;
    ifsc: string;
  }): BankAccount {
    if (!input.name.trim()) throw validationError("name", "Bank account name is required");
    if (!input.ledgerAccountCode) throw validationError("ledgerAccountCode", "Ledger account is required");
    if (!this.deps.ledger.getAccount(input.businessId, input.ledgerAccountCode)) {
      throw validationError("ledgerAccountCode", "Ledger account does not exist");
    }
    const account: BankAccount = {
      id: newId("bank"),
      businessId: input.businessId,
      name: input.name.trim(),
      ledgerAccountCode: input.ledgerAccountCode,
      accountNumberMasked: input.accountNumberMasked,
      ifsc: input.ifsc.toUpperCase(),
      active: true,
    };
    this.deps.store.insertBankAccount(account);
    return account;
  }

  /**
   * Import a statement. Re-importing bytes with the same content hash returns
   * the existing batch and inserts nothing. Rows are assigned stable sequence
   * numbers within the batch.
   */
  importStatement(input: {
    businessId: BusinessId;
    bankAccountId: string;
    parserVersion: string;
    contentHash: string;
    rows: BankStatementInputRow[];
  }): { batch: StatementImport; rows: StatementRow[]; duplicate: boolean } {
    const account = this.deps.store.getBankAccount(input.businessId, input.bankAccountId);
    if (!account || !account.active) {
      throw domainError("NOT_FOUND", `Bank account ${input.bankAccountId} not found`);
    }
    if (!input.contentHash) throw validationError("contentHash", "Content hash is required");
    if (input.rows.length === 0) throw validationError("rows", "Statement contains no rows");

    const existing = this.deps.store.findStatementImportByHash(input.businessId, input.contentHash);
    if (existing) {
      return {
        batch: existing,
        rows: this.deps.store.listStatementRows(input.businessId, existing.id),
        duplicate: true,
      };
    }

    this.deps.store.begin();
    try {
      const batch: StatementImport = {
        id: newId("stmt"),
        businessId: input.businessId,
        bankAccountId: input.bankAccountId,
        parserVersion: input.parserVersion,
        contentHash: input.contentHash,
        importedAt: this.deps.clock.now(),
        rowCount: input.rows.length,
      };
      this.deps.store.insertStatementImport(batch);

      const rows: StatementRow[] = input.rows.map((row, index) => {
        if (row.amount.isZero()) {
          throw validationError("amount", `Statement row ${index + 1} has a zero amount`);
        }
        if (!row.reference.trim()) {
          throw validationError("reference", `Statement row ${index + 1} has no reference`);
        }
        const stored: StatementRow = {
          id: newId("srow"),
          businessId: input.businessId,
          importId: batch.id,
          bankAccountId: input.bankAccountId,
          seq: index + 1,
          valueDate: row.valueDate,
          reference: row.reference,
          amount: row.amount,
          balance: row.balance,
          status: "UNMATCHED",
        };
        this.deps.store.insertStatementRow(stored);
        return stored;
      });
      this.deps.store.appendAudit(
        newAuditEvent(input.businessId, "bank.statement.import", "statement_import", batch.id, this.deps.clock.now(), {
          after: { bankAccountId: input.bankAccountId, contentHash: input.contentHash, rowCount: rows.length },
        }),
      );
      this.deps.store.commit();
      return { batch, rows, duplicate: false };
    } catch (err) {
      this.deps.store.rollback();
      throw err;
    }
  }

  /**
   * Suggest matches using only stable identifiers (provider/bank reference) or
   * an exact amount + date pair. Suggestions are for review; nothing is
   * allocated automatically here.
   */
  suggestions(businessId: BusinessId, importId?: string): BankMatchSuggestion[] {
    const rows = this.deps.store
      .listStatementRows(businessId, importId)
      .filter((r) => r.status === "UNMATCHED");
    const receipts = this.deps.store.listReceipts(businessId).filter((r) => r.status === "CONFIRMED");
    const settlements = this.deps.store.listSettlements(businessId);
    const billPayments = this.deps.store.listBillPayments(businessId);
    const out: BankMatchSuggestion[] = [];

    for (const row of rows) {
      const ref = row.reference.trim().toLowerCase();
      if (ref) {
        const receipt = receipts.find(
          (r) => r.providerPaymentId && r.providerPaymentId.toLowerCase() === ref,
        );
        if (receipt && receipt.amount.equals(row.amount)) {
          out.push({
            rowId: row.id,
            targetType: "RECEIPT",
            targetId: receipt.id,
            targetDate: receipt.businessDate,
            targetAmount: receipt.amount,
            confidence: "EXACT_REFERENCE",
            reason: `Provider payment reference ${receipt.providerPaymentId}`,
          });
          continue;
        }
        const settlement = settlements.find(
          (s) => s.reference && s.reference.toLowerCase() === ref,
        );
        if (settlement && settlement.netAmount.equals(row.amount)) {
          out.push({
            rowId: row.id,
            targetType: "SETTLEMENT",
            targetId: settlement.id,
            targetDate: settlement.businessDate,
            targetAmount: settlement.netAmount,
            confidence: "EXACT_REFERENCE",
            reason: `Settlement reference ${settlement.reference}`,
          });
          continue;
        }
      }

      // Exact amount + date is a suggestion only; same-amount ambiguity is not
      // auto-allocated.
      const receiptCandidates = receipts.filter(
        (r) => r.amount.equals(row.amount) && r.businessDate === row.valueDate,
      );
      if (receiptCandidates.length === 1) {
        const receipt = receiptCandidates[0]!;
        out.push({
          rowId: row.id,
          targetType: "RECEIPT",
          targetId: receipt.id,
          targetDate: receipt.businessDate,
          targetAmount: receipt.amount,
          confidence: "AMOUNT_AND_DATE",
          reason: "Single receipt with the same amount and date",
        });
        continue;
      }
      const settlementCandidates = settlements.filter(
        (s) => s.netAmount.equals(row.amount) && s.businessDate === row.valueDate,
      );
      if (settlementCandidates.length === 1) {
        const settlement = settlementCandidates[0]!;
        out.push({
          rowId: row.id,
          targetType: "SETTLEMENT",
          targetId: settlement.id,
          targetDate: settlement.businessDate,
          targetAmount: settlement.netAmount,
          confidence: "AMOUNT_AND_DATE",
          reason: "Single settlement with the same net amount and date",
        });
        continue;
      }
      const paymentCandidates = billPayments.filter(
        (p) => p.amount.equals(row.amount.negate()) && p.businessDate === row.valueDate,
      );
      if (paymentCandidates.length === 1) {
        const payment = paymentCandidates[0]!;
        out.push({
          rowId: row.id,
          targetType: "BILL_PAYMENT",
          targetId: payment.id,
          targetDate: payment.businessDate,
          targetAmount: payment.amount,
          confidence: "AMOUNT_AND_DATE",
          reason: "Single supplier payment with the same amount and date",
        });
      }
    }
    return out;
  }

  match(
    businessId: BusinessId,
    rowId: string,
    targetType: BankMatchTargetType,
    targetId: string,
    actorId?: string,
  ): StatementRow {
    const row = this.deps.store.getStatementRow(businessId, rowId);
    if (!row) throw domainError("NOT_FOUND", `Statement row ${rowId} not found`);
    if (row.status === "MATCHED") {
      throw domainError("INVALID_STATE_TRANSITION", "Statement row is already matched");
    }
    if (row.status === "EXCLUDED") {
      throw domainError("INVALID_STATE_TRANSITION", "Excluded statement row cannot be matched");
    }

    const target = this.resolveTarget(businessId, targetType, targetId);
    // Deposits match receipts/settlements; supplier payments leave the account,
    // so the statement row is negative while the payment amount is positive.
    const expected = targetType === "BILL_PAYMENT" ? row.amount.negate() : row.amount;
    if (!target.amount.equals(expected) || expected.isNegative()) {
      throw domainError(
        "VALIDATION_ERROR",
        `Statement amount ${row.amount} does not match ${targetType} ${targetId} amount ${target.amount}`,
      );
    }
    // A book movement may be matched by one statement row only.
    const alreadyMatched = this.deps.store
      .listStatementRows(businessId)
      .find(
        (r) =>
          r.id !== row.id &&
          r.status === "MATCHED" &&
          r.matchedTargetType === targetType &&
          r.matchedTargetId === targetId,
      );
    if (alreadyMatched) {
      throw domainError("DUPLICATE_POSTING", `Target ${targetType}/${targetId} is already matched`);
    }

    const matched: StatementRow = {
      ...row,
      status: "MATCHED",
      matchedTargetType: targetType,
      matchedTargetId: targetId,
      matchedAt: this.deps.clock.now(),
    };
    this.deps.store.updateStatementRow(matched);
    this.deps.store.appendAudit(
      newAuditEvent(businessId, "bank.match", "statement_row", rowId, this.deps.clock.now(), {
        actorId,
        after: { targetType, targetId },
      }),
    );
    return matched;
  }

  unmatch(businessId: BusinessId, rowId: string, reason: string, actorId?: string): StatementRow {
    const row = this.deps.store.getStatementRow(businessId, rowId);
    if (!row) throw domainError("NOT_FOUND", `Statement row ${rowId} not found`);
    if (row.status !== "MATCHED") {
      throw domainError("INVALID_STATE_TRANSITION", "Only a matched row can be unmatched");
    }
    const updated: StatementRow = {
      ...row,
      status: "UNMATCHED",
      matchedTargetType: undefined,
      matchedTargetId: undefined,
      matchedAt: undefined,
    };
    this.deps.store.updateStatementRow(updated);
    this.deps.store.appendAudit(
      newAuditEvent(businessId, "bank.unmatch", "statement_row", rowId, this.deps.clock.now(), {
        actorId,
        reason,
        before: { targetType: row.matchedTargetType, targetId: row.matchedTargetId },
      }),
    );
    return updated;
  }

  exclude(businessId: BusinessId, rowId: string, reason: string, actorId?: string): StatementRow {
    const row = this.deps.store.getStatementRow(businessId, rowId);
    if (!row) throw domainError("NOT_FOUND", `Statement row ${rowId} not found`);
    if (row.status === "MATCHED") {
      throw domainError("INVALID_STATE_TRANSITION", "Unmatch before excluding a statement row");
    }
    if (!reason.trim()) throw validationError("reason", "An exclusion reason is required");
    const updated: StatementRow = { ...row, status: "EXCLUDED", excludeReason: reason };
    this.deps.store.updateStatementRow(updated);
    this.deps.store.appendAudit(
      newAuditEvent(businessId, "bank.exclude", "statement_row", rowId, this.deps.clock.now(), {
        actorId,
        reason,
      }),
    );
    return updated;
  }

  summary(businessId: BusinessId, bankAccountId: string, importId?: string): BankReconciliationSummary {
    const account = this.deps.store.getBankAccount(businessId, bankAccountId);
    if (!account) throw domainError("NOT_FOUND", `Bank account ${bankAccountId} not found`);
    const rows = this.deps.store
      .listStatementRows(businessId, importId)
      .filter((r) => r.bankAccountId === bankAccountId);
    const statementMovement = rows.reduce((sum, r) => sum.add(r.amount), MoneyValue.zero());
    const bookMovement = this.deps.ledger
      .listJournalLines(businessId)
      .filter((line) => line.account === account.ledgerAccountCode)
      .reduce((sum, line) => sum.add(line.debit).sub(line.credit), MoneyValue.zero());

    const matched = rows.filter((r) => r.status === "MATCHED").length;
    const unmatched = rows.filter((r) => r.status === "UNMATCHED").length;
    const excluded = rows.filter((r) => r.status === "EXCLUDED").length;
    return {
      bankAccountId,
      statementRows: rows.length,
      matched,
      unmatched,
      excluded,
      bookMovement,
      statementMovement,
      difference: bookMovement.sub(statementMovement),
      unmatchedRows: rows.filter((r) => r.status === "UNMATCHED"),
    };
  }

  private resolveTarget(
    businessId: BusinessId,
    targetType: BankMatchTargetType,
    targetId: string,
  ): { amount: Money; date: BusinessDate } {
    if (targetType === "RECEIPT") {
      const receipt = this.deps.store.getReceipt(businessId, targetId);
      if (!receipt || receipt.status !== "CONFIRMED") {
        throw domainError("NOT_FOUND", `Confirmed receipt ${targetId} not found`);
      }
      return { amount: receipt.amount, date: receipt.businessDate };
    }
    if (targetType === "SETTLEMENT") {
      const settlement = this.deps.store
        .listSettlements(businessId)
        .find((s) => s.id === targetId);
      if (!settlement) throw domainError("NOT_FOUND", `Settlement ${targetId} not found`);
      return { amount: settlement.netAmount, date: settlement.businessDate };
    }
    if (targetType === "BILL_PAYMENT") {
      const payment = this.deps.store
        .listBillPayments(businessId)
        .find((p) => p.id === targetId);
      if (!payment) throw domainError("NOT_FOUND", `Supplier payment ${targetId} not found`);
      return { amount: payment.amount, date: payment.businessDate };
    }
    throw validationError("targetType", "Journal matching is not enabled in R1");
  }
}
