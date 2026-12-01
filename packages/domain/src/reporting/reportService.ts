import type { BusinessDate } from "../dates.js";
import { daysBetween } from "../dates.js";
import type { BusinessId } from "../ids.js";
import type { LedgerStore, JournalLineView } from "../ledger/store.js";
import type { Account, JournalSourceKind } from "../ledger/types.js";
import type { SalesStore } from "../sales/store.js";
import type { PaymentStore } from "../payments/store.js";
import type { PurchasingStore } from "../purchasing/store.js";
import type { InventoryStore } from "../inventory/store.js";
import type { PartyStore } from "../parties/store.js";
import type { CatalogueStore } from "../catalogue/store.js";
import type { BankingStore } from "../banking/store.js";
import type { OpeningItemStore } from "../imports/types.js";
import { Decimal, Money, proratePaise } from "../money/index.js";

export interface AccountBalance {
  account: Account;
  debitTotal: Money;
  creditTotal: Money;
  /** debitTotal - creditTotal (positive = debit balance). */
  balance: Money;
}

export interface TrialBalance {
  businessId: BusinessId;
  accounts: AccountBalance[];
  totalDebit: Money;
  totalCredit: Money;
  balanced: boolean;
}

export interface IncomeStatement {
  businessId: BusinessId;
  from: BusinessDate;
  to: BusinessDate;
  income: AccountBalance[];
  expenses: AccountBalance[];
  totalIncome: Money;
  totalExpenses: Money;
  netProfit: Money;
}

export interface BalanceSheet {
  businessId: BusinessId;
  asOf: BusinessDate;
  assets: AccountBalance[];
  liabilities: AccountBalance[];
  equity: AccountBalance[];
  totalAssets: Money;
  totalLiabilities: Money;
  totalEquity: Money;
  /** Current-period earnings not yet closed to an equity account. */
  currentEarnings: Money;
  totalLiabilitiesAndEquity: Money;
  balanced: boolean;
}

export interface AgingBucket {
  label: string;
  amount: Money;
}

export interface PartyAging {
  partyId: string;
  partyName: string;
  total: Money;
  buckets: AgingBucket[];
}

export interface PartyStatementLine {
  date: BusinessDate;
  description: string;
  kind:
    | "INVOICE"
    | "RECEIPT"
    | "CREDIT_NOTE"
    | "ADJUSTMENT"
    | "BILL"
    | "BILL_PAYMENT"
    | "PURCHASE_RETURN"
    | "REVERSAL"
    | "OPENING";
  accountCode: string;
  debit: Money;
  credit: Money;
  /** Debit-positive running balance. A supplier statement is normally negative. */
  balance: Money;
}

export interface StockReportRow {
  itemId: string;
  itemName?: string;
  locationId: string;
  quantity: string;
  averageCost: Money;
  value: Money;
}

export interface GeneralLedgerRow {
  date: BusinessDate;
  journalId: string;
  sourceKind: JournalSourceKind;
  description: string;
  debit: Money;
  credit: Money;
  balance: Money;
}

export interface CashBankBookRow {
  date: BusinessDate;
  accountCode: string;
  accountName: string;
  description: string;
  debit: Money;
  credit: Money;
  balance: Money;
}

export type ExceptionKind =
  | "UNMATCHED_BANK_ROW"
  | "UNALLOCATED_RECEIPT"
  | "UNMATCHED_SETTLEMENT"
  | "PENDING_PAYMENT_REQUEST"
  | "UNKNOWN_PAYOUT"
  | "OVERDUE_RECEIVABLE"
  | "OVERDUE_PAYABLE"
  | "UNBALANCED_TRIAL_BALANCE";

export interface ReconciliationException {
  kind: ExceptionKind;
  severity: "INFO" | "WARNING" | "CRITICAL";
  message: string;
  referenceId?: string;
  date?: BusinessDate;
  amount?: Money;
}

export interface ReportDeps {
  store: LedgerStore &
    SalesStore &
    PaymentStore &
    PurchasingStore &
    InventoryStore &
    CatalogueStore &
    PartyStore &
    BankingStore &
    OpeningItemStore;
}

export class ReportService {
  constructor(private readonly deps: ReportDeps) {}

  private lines(businessId: BusinessId, asOf?: BusinessDate): JournalLineView[] {
    let lines = this.deps.store.listJournalLines(businessId);
    if (asOf) lines = lines.filter((l) => l.effectiveDate <= asOf);
    return lines;
  }

  accountBalances(businessId: BusinessId, asOf?: BusinessDate): AccountBalance[] {
    const accounts = this.deps.store.listAccounts(businessId);
    const totals = new Map<string, { debit: Money; credit: Money }>();
    for (const account of accounts) {
      totals.set(account.code, { debit: Money.zero(), credit: Money.zero() });
    }
    for (const line of this.lines(businessId, asOf)) {
      const t = totals.get(line.account);
      if (!t) continue;
      t.debit = t.debit.add(line.debit);
      t.credit = t.credit.add(line.credit);
    }
    return accounts.map((account) => {
      const t = totals.get(account.code)!;
      return {
        account,
        debitTotal: t.debit,
        creditTotal: t.credit,
        balance: t.debit.sub(t.credit),
      };
    });
  }

  trialBalance(businessId: BusinessId, asOf?: BusinessDate): TrialBalance {
    const accounts = this.accountBalances(businessId, asOf);
    const totalDebit = accounts.reduce((sum, a) => sum.add(a.debitTotal), Money.zero());
    const totalCredit = accounts.reduce((sum, a) => sum.add(a.creditTotal), Money.zero());
    return { businessId, accounts, totalDebit, totalCredit, balanced: totalDebit.equals(totalCredit) };
  }

  incomeStatement(businessId: BusinessId, from: BusinessDate, to: BusinessDate): IncomeStatement {
    const accounts = this.deps.store.listAccounts(businessId);
    const totals = new Map<string, { debit: Money; credit: Money }>();
    for (const line of this.deps.store.listJournalLines(businessId)) {
      if (line.effectiveDate < from || line.effectiveDate > to) continue;
      const t = totals.get(line.account) ?? { debit: Money.zero(), credit: Money.zero() };
      t.debit = t.debit.add(line.debit);
      t.credit = t.credit.add(line.credit);
      totals.set(line.account, t);
    }
    const toBalance = (account: Account): AccountBalance => {
      const t = totals.get(account.code) ?? { debit: Money.zero(), credit: Money.zero() };
      return { account, debitTotal: t.debit, creditTotal: t.credit, balance: t.debit.sub(t.credit) };
    };
    const income = accounts.filter((a) => a.type === "INCOME").map(toBalance);
    const expenses = accounts.filter((a) => a.type === "EXPENSE").map(toBalance);
    const totalIncome = income.reduce((s, a) => s.add(a.creditTotal).sub(a.debitTotal), Money.zero());
    const totalExpenses = expenses.reduce((s, a) => s.add(a.debitTotal).sub(a.creditTotal), Money.zero());
    return {
      businessId,
      from,
      to,
      income,
      expenses,
      totalIncome,
      totalExpenses,
      netProfit: totalIncome.sub(totalExpenses),
    };
  }

  balanceSheet(businessId: BusinessId, asOf: BusinessDate): BalanceSheet {
    const accounts = this.accountBalances(businessId, asOf);
    const assets = accounts.filter((a) => a.account.type === "ASSET");
    const liabilities = accounts.filter((a) => a.account.type === "LIABILITY");
    const equity = accounts.filter((a) => a.account.type === "EQUITY");
    const totalAssets = assets
      .reduce((s, a) => s.add(a.balance), Money.zero());
    const totalLiabilities = liabilities
      .reduce((s, a) => s.add(a.balance.negate()), Money.zero());
    const equityClosing = equity.reduce((s, a) => s.add(a.balance.negate()), Money.zero());

    // P&L accounts are not closed monthly in the prototype. Include earnings
    // since inception so the sheet reconciles to the same journal set.
    const income = accounts
      .filter((a) => a.account.type === "INCOME")
      .reduce((s, a) => s.add(a.creditTotal).sub(a.debitTotal), Money.zero());
    const expenses = accounts
      .filter((a) => a.account.type === "EXPENSE")
      .reduce((s, a) => s.add(a.debitTotal).sub(a.creditTotal), Money.zero());
    const currentEarnings = income.sub(expenses);
    const totalEquity = equityClosing.add(currentEarnings);
    const totalLiabilitiesAndEquity = totalLiabilities.add(totalEquity);
    return {
      businessId,
      asOf,
      assets,
      liabilities,
      equity,
      totalAssets,
      totalLiabilities,
      totalEquity,
      currentEarnings,
      totalLiabilitiesAndEquity,
      balanced: totalAssets.equals(totalLiabilitiesAndEquity),
    };
  }

  /** Net receivable/payable balance for a party from control-account lines. */
  partyBalance(businessId: BusinessId, partyId: string): Money {
    let receivable = Money.zero();
    let payable = Money.zero();
    for (const line of this.deps.store.listJournalLines(businessId)) {
      if (line.partyId !== partyId) continue;
      const account = this.deps.store.getAccount(businessId, line.account);
      if (!account) continue;
      if (account.control === "RECEIVABLES") {
        receivable = receivable.add(line.debit).sub(line.credit);
      } else if (account.control === "PAYABLES") {
        payable = payable.add(line.credit).sub(line.debit);
      }
    }
    return receivable.sub(payable);
  }

  /** Aging of customer receivables by invoice due date, as of a business date. */
  arAging(businessId: BusinessId, asOf: BusinessDate): PartyAging[] {
    const invoices = this.deps.store
      .listInvoices(businessId)
      .filter((i) => i.status === "POSTED" && i.invoiceDate <= asOf);
    const byParty = new Map<string, PartyAging>();
    for (const invoice of invoices) {
      const allocated = this.deps.store
        .listAllocations(businessId)
        .filter(
          (a) =>
            a.targetType === "INVOICE" &&
            a.targetId === invoice.id &&
            !a.reversedByAllocationId &&
            a.businessDate <= asOf,
        )
        .reduce((s, a) => s.add(a.amount), Money.zero());
      const credited = this.deps.store
        .listCreditNotes(businessId)
        .filter((n) => n.invoiceId === invoice.id && n.status === "POSTED" && n.businessDate <= asOf)
        .reduce((s, n) => s.add(n.totals.total), Money.zero());
      const outstanding = invoice.totals.total.sub(allocated).sub(credited);
      if (!outstanding.isPositive()) continue;
      const due = invoice.dueDate ?? invoice.invoiceDate;
      const overdueDays = Math.max(0, daysBetween(due, asOf));
      const bucket = agingLabel(overdueDays);
      const party = this.deps.store.getParty(businessId, invoice.buyerPartyId);
      addAging(byParty, invoice.buyerPartyId, party?.name ?? invoice.buyerPartyId, bucket, outstanding);
    }
    for (const opening of this.deps.store
      .listOpeningItems(businessId)
      .filter((i) => i.type === "RECEIVABLE")) {
      const bucket = agingLabel(Math.max(0, daysBetween(opening.dueDate ?? asOf, asOf)));
      const party = this.deps.store.getParty(businessId, opening.partyId);
      addAging(byParty, opening.partyId, party?.name ?? opening.partyId, bucket, opening.amount);
    }
    return [...byParty.values()].sort((a, b) => b.total.compare(a.total));
  }

  /** Aging of supplier payables by bill due date. */
  apAging(businessId: BusinessId, asOf: BusinessDate): PartyAging[] {
    const byParty = new Map<string, PartyAging>();
    for (const bill of this.deps.store.listBills(businessId).filter((b) => b.status === "POSTED" && b.billDate <= asOf)) {
      const paid = this.deps.store
        .listBillPayments(businessId)
        .filter((p) => p.billId === bill.id && p.businessDate <= asOf)
        .reduce((s, p) => s.add(p.amount), Money.zero());
      const returned = this.deps.store
        .listPurchaseReturns(businessId)
        .filter((r) => r.billId === bill.id && r.businessDate <= asOf)
        .reduce((s, r) => s.add(r.total), Money.zero());
      const outstanding = bill.totals.total.sub(paid).sub(returned);
      if (!outstanding.isPositive()) continue;
      const due = bill.dueDate ?? bill.billDate;
      const overdueDays = Math.max(0, daysBetween(due, asOf));
      const party = this.deps.store.getParty(businessId, bill.supplierPartyId);
      addAging(byParty, bill.supplierPartyId, party?.name ?? bill.supplierPartyId, agingLabel(overdueDays), outstanding);
    }
    for (const opening of this.deps.store
      .listOpeningItems(businessId)
      .filter((i) => i.type === "PAYABLE")) {
      const bucket = agingLabel(Math.max(0, daysBetween(opening.dueDate ?? asOf, asOf)));
      const party = this.deps.store.getParty(businessId, opening.partyId);
      addAging(byParty, opening.partyId, party?.name ?? opening.partyId, bucket, opening.amount);
    }
    return [...byParty.values()].sort((a, b) => b.total.compare(a.total));
  }

  /**
   * Running statement for a party from the control-account journal lines. This
   * makes allocations, credit notes and reversals visible without re-deriving
   * them from mutable projections.
   */
  partyStatement(businessId: BusinessId, partyId: string, asOf?: BusinessDate): PartyStatementLine[] {
    const party = this.deps.store.getParty(businessId, partyId);
    if (!party) return [];
    const journals = new Map(
      this.deps.store.listJournals(businessId).map((journal) => [journal.id, journal]),
    );
    const lines = this.deps.store
      .listJournalLines(businessId)
      .filter((line) => {
        if (line.partyId !== partyId) return false;
        const account = this.deps.store.getAccount(businessId, line.account);
        if (!account || (account.control !== "RECEIVABLES" && account.control !== "PAYABLES")) return false;
        return asOf === undefined || line.effectiveDate <= asOf;
      })
      .sort((a, b) =>
        a.effectiveDate < b.effectiveDate
          ? -1
          : a.effectiveDate > b.effectiveDate
            ? 1
            : a.journalId < b.journalId
              ? -1
              : 1,
      );
    let balance = Money.zero();
    return lines.map((line) => {
      const journal = journals.get(line.journalId);
      balance = balance.add(line.debit).sub(line.credit);
      return {
        date: line.effectiveDate,
        description: line.description ?? journal?.description ?? line.journalId,
        kind: statementKind(journal?.source.kind),
        accountCode: line.account,
        debit: line.debit,
        credit: line.credit,
        balance,
      };
    });
  }

  generalLedger(
    businessId: BusinessId,
    accountCode: string,
    from: BusinessDate,
    to: BusinessDate,
  ): GeneralLedgerRow[] {
    const account = this.deps.store.getAccount(businessId, accountCode);
    if (!account) return [];
    const journals = new Map(
      this.deps.store.listJournals(businessId).map((journal) => [journal.id, journal]),
    );
    let balance = Money.zero();
    return this.deps.store
      .listJournalLines(businessId)
      .filter(
        (line) =>
          line.account === accountCode && line.effectiveDate >= from && line.effectiveDate <= to,
      )
      .sort((a, b) =>
        a.effectiveDate < b.effectiveDate
          ? -1
          : a.effectiveDate > b.effectiveDate
            ? 1
            : a.journalId < b.journalId
              ? -1
              : 1,
      )
      .map((line) => {
        balance = balance.add(line.debit).sub(line.credit);
        const journal = journals.get(line.journalId);
        return {
          date: line.effectiveDate,
          journalId: line.journalId,
          sourceKind: journal?.source.kind ?? "JOURNAL_ADJUSTMENT",
          description: line.description ?? journal?.description ?? line.journalId,
          debit: line.debit,
          credit: line.credit,
          balance,
        };
      });
  }

  /** Book cash and bank movements; imported statement balances are reported separately. */
  cashBankBook(businessId: BusinessId, from: BusinessDate, to: BusinessDate): CashBankBookRow[] {
    const accounts = this.deps.store
      .listAccounts(businessId)
      .filter((a) => a.control === "CASH" || a.control === "BANK");
    const journals = new Map(
      this.deps.store.listJournals(businessId).map((journal) => [journal.id, journal]),
    );
    const rows: CashBankBookRow[] = [];
    for (const account of accounts) {
      let balance = Money.zero();
      const lines = this.deps.store
        .listJournalLines(businessId)
        .filter(
          (line) =>
            line.account === account.code && line.effectiveDate >= from && line.effectiveDate <= to,
        )
        .sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : 0));
      for (const line of lines) {
        balance = balance.add(line.debit).sub(line.credit);
        rows.push({
          date: line.effectiveDate,
          accountCode: account.code,
          accountName: account.name,
          description: line.description ?? journals.get(line.journalId)?.description ?? line.journalId,
          debit: line.debit,
          credit: line.credit,
          balance,
        });
      }
    }
    return rows.sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1 : a.accountCode < b.accountCode ? -1 : 1,
    );
  }

  stockReport(businessId: BusinessId): StockReportRow[] {
    return this.deps.store
      .listCosting(businessId)
      .filter((c) => !c.quantity.isZero() || !c.totalValue.isZero())
      .map((c) => {
        const item = this.deps.store.getItem(businessId, c.itemId);
        const average =
          c.quantity.isZero()
            ? Money.zero()
            : Money.fromPaise(
                proratePaise(c.totalValue.paise, Decimal.one(), c.quantity),
              );
        return {
          itemId: c.itemId,
          itemName: item?.name,
          locationId: c.locationId,
          quantity: c.quantity.toString(),
          averageCost: average,
          value: c.totalValue,
        };
      });
  }

  /** Visible reconciliation and control exceptions for the close checklist. */
  reconciliationExceptions(businessId: BusinessId, asOf: BusinessDate): ReconciliationException[] {
    const out: ReconciliationException[] = [];
    for (const row of this.deps.store.listStatementRows(businessId)) {
      if (row.status === "UNMATCHED" && row.valueDate <= asOf) {
        out.push({
          kind: "UNMATCHED_BANK_ROW",
          severity: "WARNING",
          message: `Bank statement row ${row.reference} is unmatched`,
          referenceId: row.id,
          date: row.valueDate,
          amount: row.amount,
        });
      }
    }
    for (const receipt of this.deps.store.listReceipts(businessId)) {
      if (receipt.status !== "CONFIRMED" || receipt.businessDate > asOf) continue;
      const allocated = this.deps.store
        .listAllocations(businessId)
        .filter((a) => a.receiptId === receipt.id && !a.reversedByAllocationId)
        .reduce((s, a) => s.add(a.amount), Money.zero());
      const remaining = receipt.amount.sub(allocated);
      if (remaining.isPositive()) {
        out.push({
          kind: "UNALLOCATED_RECEIPT",
          severity: "WARNING",
          message: `Receipt has ${remaining} unallocated`,
          referenceId: receipt.id,
          date: receipt.businessDate,
          amount: remaining,
        });
      }
    }
    const matchedSettlements = new Set(
      this.deps.store
        .listStatementRows(businessId)
        .filter((r) => r.status === "MATCHED" && r.matchedTargetType === "SETTLEMENT")
        .map((r) => r.matchedTargetId),
    );
    for (const settlement of this.deps.store.listSettlements(businessId)) {
      if (!matchedSettlements.has(settlement.id) && settlement.businessDate <= asOf) {
        out.push({
          kind: "UNMATCHED_SETTLEMENT",
          severity: "WARNING",
          message: `Provider settlement ${settlement.reference ?? settlement.id} is not bank-matched`,
          referenceId: settlement.id,
          date: settlement.businessDate,
          amount: settlement.netAmount,
        });
      }
    }
    for (const request of this.deps.store.listPaymentRequests(businessId)) {
      if (request.status === "PENDING" || request.status === "CREATED") {
        out.push({
          kind: "PENDING_PAYMENT_REQUEST",
          severity: "INFO",
          message: `Payment request is ${request.status}`,
          referenceId: request.id,
          amount: request.amount,
        });
      }
    }
    for (const attempt of this.deps.store.listPayoutAttempts(businessId)) {
      if (attempt.status === "UNKNOWN") {
        out.push({
          kind: "UNKNOWN_PAYOUT",
          severity: "CRITICAL",
          message: "Payout outcome is unknown; query the original attempt before retrying",
          referenceId: attempt.id,
        });
      }
    }
    for (const aging of this.arAging(businessId, asOf)) {
      const overdue = aging.buckets
        .filter((b) => b.label !== "current")
        .reduce((s, b) => s.add(b.amount), Money.zero());
      if (overdue.isPositive()) {
        out.push({
          kind: "OVERDUE_RECEIVABLE",
          severity: "INFO",
          message: `${aging.partyName} has overdue receivables`,
          referenceId: aging.partyId,
          amount: overdue,
        });
      }
    }
    for (const aging of this.apAging(businessId, asOf)) {
      const overdue = aging.buckets
        .filter((b) => b.label !== "current")
        .reduce((s, b) => s.add(b.amount), Money.zero());
      if (overdue.isPositive()) {
        out.push({
          kind: "OVERDUE_PAYABLE",
          severity: "INFO",
          message: `${aging.partyName} has overdue payables`,
          referenceId: aging.partyId,
          amount: overdue,
        });
      }
    }
    const trial = this.trialBalance(businessId, asOf);
    if (!trial.balanced) {
      out.push({
        kind: "UNBALANCED_TRIAL_BALANCE",
        severity: "CRITICAL",
        message: `Trial balance is unbalanced: debit ${trial.totalDebit} vs credit ${trial.totalCredit}`,
        amount: trial.totalDebit.sub(trial.totalCredit),
      });
    }
    return out;
  }
}

function addAging(
  byParty: Map<string, PartyAging>,
  partyId: string,
  partyName: string,
  bucket: string,
  amount: Money,
): void {
  const entry = byParty.get(partyId) ?? {
    partyId,
    partyName,
    total: Money.zero(),
    buckets: [] as AgingBucket[],
  };
  const existing = entry.buckets.find((b) => b.label === bucket);
  if (existing) existing.amount = existing.amount.add(amount);
  else entry.buckets.push({ label: bucket, amount });
  entry.total = entry.total.add(amount);
  byParty.set(partyId, entry);
}

function agingLabel(overdueDays: number): string {
  if (overdueDays <= 0) return "current";
  if (overdueDays <= 30) return "1-30";
  if (overdueDays <= 60) return "31-60";
  if (overdueDays <= 90) return "61-90";
  return "90+";
}

function statementKind(kind: JournalSourceKind | undefined): PartyStatementLine["kind"] {
  switch (kind) {
    case "INVOICE":
      return "INVOICE";
    case "CREDIT_NOTE":
      return "CREDIT_NOTE";
    case "RECEIPT":
      return "RECEIPT";
    case "BILL":
      return "BILL";
    case "PAYOUT":
      return "BILL_PAYMENT";
    case "PURCHASE_RETURN":
      return "PURCHASE_RETURN";
    case "REVERSAL":
      return "REVERSAL";
    case "OPENING_BALANCE":
      return "OPENING";
    default:
      return "ADJUSTMENT";
  }
}
