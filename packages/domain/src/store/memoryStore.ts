import { domainError } from "../errors.js";
import type { Account, AccountingPeriod, Journal, JournalSource } from "../ledger/types.js";
import type { LedgerStore as LedgerStorePort } from "../ledger/store.js";
import type { AuditEvent, AuditStore } from "../port/audit.js";
import type { OutboxMessage, OutboxStore } from "../port/outbox.js";
import type { PartyStore } from "../parties/store.js";
import type { BeneficiaryVersion, Party } from "../parties/types.js";
import type { CatalogueStore } from "../catalogue/store.js";
import type { Item, TaxCategory, UnitConversion } from "../catalogue/types.js";
import type { TaxStore } from "../tax/store.js";
import type { DocumentTaxFact, GstSnapshot, TaxRuleVersion } from "../tax/types.js";
import type { InventoryStore } from "../inventory/store.js";
import type { CostingRecord, StockLocation, StockMovement, StockMovementSource } from "../inventory/types.js";
import type { SalesStore } from "../sales/store.js";
import type { CreditNote, DocumentSeries, Invoice } from "../sales/types.js";
import type { PurchasingStore } from "../purchasing/store.js";
import type {
  Bill,
  BillPayment,
  PurchaseOrder,
  PurchaseReturn,
  SupplierAdjustment,
} from "../purchasing/types.js";
import type { BankingStore } from "../banking/store.js";
import type { BankAccount, StatementImport, StatementRow } from "../banking/types.js";
import type { PaymentStore } from "../payments/store.js";
import type {
  Allocation,
  PaymentRequest,
  PayoutAttempt,
  PayoutProposal,
  Receipt,
  Refund,
  Settlement,
} from "../payments/types.js";
import type { OpeningItemStore } from "../imports/types.js";
import type { OpeningItem } from "../imports/types.js";
import type { IdempotencyStore } from "../idempotency/types.js";
import type { IdempotencyRecord } from "../idempotency/types.js";
import { deepClone } from "./clone.js";

interface MemoryState {
  accounts: Account[];
  periods: AccountingPeriod[];
  journals: Journal[];
  audit: AuditEvent[];
  outbox: OutboxMessage[];
  outboxSequence: Record<string, bigint>;
  parties: Party[];
  beneficiaries: BeneficiaryVersion[];
  items: Item[];
  taxCategories: TaxCategory[];
  unitConversions: UnitConversion[];
  taxRules: TaxRuleVersion[];
  taxFacts: DocumentTaxFact[];
  gstSnapshots: GstSnapshot[];
  locations: StockLocation[];
  costing: CostingRecord[];
  movements: StockMovement[];
  invoices: Invoice[];
  series: DocumentSeries[];
  creditNotes: CreditNote[];
  purchaseOrders: PurchaseOrder[];
  bills: Bill[];
  billPayments: BillPayment[];
  purchaseReturns: PurchaseReturn[];
  supplierAdjustments: SupplierAdjustment[];
  bankAccounts: BankAccount[];
  statementImports: StatementImport[];
  statementRows: StatementRow[];
  paymentRequests: PaymentRequest[];
  receipts: Receipt[];
  allocations: Allocation[];
  refunds: Refund[];
  settlements: Settlement[];
  payoutProposals: PayoutProposal[];
  payoutAttempts: PayoutAttempt[];
  openingItems: OpeningItem[];
  openingPosted: Set<string>;
  idempotency: IdempotencyRecord[];
}

export type { JournalSource };

/**
 * In-memory store implementing every domain port. Used for tests and local
 * runs. It stages writes behind `begin`/`commit`/`rollback` and enforces the
 * same invariants the Postgres store enforces: source/action financial
 * uniqueness, journal immutability (no update API), and optimistic-version
 * conflicts on mutable records.
 */
export class MemoryStore
  implements
    LedgerStorePort,
    AuditStore,
    OutboxStore,
    PartyStore,
    CatalogueStore,
    TaxStore,
    InventoryStore,
    SalesStore,
    PurchasingStore,
    PaymentStore,
    BankingStore,
    OpeningItemStore,
    IdempotencyStore
{
  private state: MemoryState = this.emptyState();
  private staged: MemoryState | undefined;

  private emptyState(): MemoryState {
    return {
      accounts: [],
      periods: [],
      journals: [],
      audit: [],
      outbox: [],
      outboxSequence: {},
      parties: [],
      beneficiaries: [],
      items: [],
      taxCategories: [],
      unitConversions: [],
      taxRules: [],
      taxFacts: [],
      gstSnapshots: [],
      locations: [],
      costing: [],
      movements: [],
      invoices: [],
      series: [],
      creditNotes: [],
      purchaseOrders: [],
      bills: [],
      billPayments: [],
      purchaseReturns: [],
      supplierAdjustments: [],
      bankAccounts: [],
      statementImports: [],
      statementRows: [],
      paymentRequests: [],
      receipts: [],
      allocations: [],
      refunds: [],
      settlements: [],
      payoutProposals: [],
      payoutAttempts: [],
      openingItems: [],
      openingPosted: new Set<string>(),
      idempotency: [],
    };
  }

  // ---- transactions -------------------------------------------------------
  begin(): void {
    if (this.staged) throw new Error("Transaction already active");
    this.staged = deepClone(this.state);
  }

  commit(): void {
    if (!this.staged) throw new Error("No active transaction");
    this.state = this.staged;
    this.staged = undefined;
  }

  rollback(): void {
    if (!this.staged) throw new Error("No active transaction");
    this.staged = undefined;
  }

  private get current(): MemoryState {
    return this.staged ?? this.state;
  }

  // ---- accounts -----------------------------------------------------------
  seedAccounts(accounts: Account[]): void {
    for (const account of accounts) {
      const existing = this.current.accounts.find(
        (a) => a.businessId === account.businessId && a.code === account.code,
      );
      if (existing) throw domainError("VALIDATION_ERROR", `Account ${account.code} already exists`);
      this.current.accounts.push(account);
    }
  }

  listAccounts(businessId: string): Account[] {
    return this.current.accounts.filter((a) => a.businessId === businessId);
  }

  getAccount(businessId: string, code: string): Account | undefined {
    return this.current.accounts.find((a) => a.businessId === businessId && a.code === code);
  }

  // ---- periods ------------------------------------------------------------
  listPeriods(businessId: string): AccountingPeriod[] {
    return this.current.periods.filter((p) => p.businessId === businessId);
  }

  getPeriod(businessId: string, periodKey: string): AccountingPeriod | undefined {
    return this.current.periods.find((p) => p.businessId === businessId && p.periodKey === periodKey);
  }

  upsertPeriod(period: AccountingPeriod): void {
    const index = this.current.periods.findIndex(
      (p) => p.businessId === period.businessId && p.periodKey === period.periodKey,
    );
    if (index >= 0) this.current.periods[index] = period;
    else this.current.periods.push(period);
  }

  isPeriodClosed(businessId: string, periodKey: string): boolean {
    return this.getPeriod(businessId, periodKey)?.status === "CLOSED";
  }

  // ---- journals -----------------------------------------------------------
  getJournal(businessId: string, id: string): Journal | undefined {
    return this.current.journals.find((j) => j.businessId === businessId && j.id === id);
  }

  listJournals(businessId: string): Journal[] {
    return this.current.journals.filter((j) => j.businessId === businessId);
  }

  listJournalLines(businessId: string): Array<Journal["lines"][number] & { journalId: string; effectiveDate: string; periodKey: string }> {
    return this.current.journals
      .filter((j) => j.businessId === businessId)
      .flatMap((j) =>
        j.lines.map((line) => ({
          ...line,
          journalId: j.id,
          effectiveDate: j.effectiveDate,
          periodKey: j.periodKey,
        })),
      );
  }

  hasPostedSource(businessId: string, source: JournalSource): boolean {
    return this.current.journals.some(
      (j) =>
        j.businessId === businessId &&
        j.source.kind === source.kind &&
        j.source.id === source.id &&
        j.source.action === source.action,
    );
  }

  insertJournal(journal: Journal): void {
    if (this.hasPostedSource(journal.businessId, journal.source)) {
      throw domainError(
        "DUPLICATE_POSTING",
        `Source ${journal.source.kind}/${journal.source.id} action "${journal.source.action}" already posted`,
      );
    }
    this.current.journals.push(journal);
  }

  // ---- audit --------------------------------------------------------------
  appendAudit(event: AuditEvent): void {
    this.current.audit.push(event);
  }

  listAudit(businessId: string, targetType?: string, targetId?: string): AuditEvent[] {
    return this.current.audit.filter(
      (e) =>
        e.businessId === businessId &&
        (targetType === undefined || e.targetType === targetType) &&
        (targetId === undefined || e.targetId === targetId),
    );
  }

  // ---- outbox -------------------------------------------------------------
  appendOutbox(message: OutboxMessage): void {
    const next = (this.current.outboxSequence[message.businessId] ?? 0n) + 1n;
    this.current.outboxSequence[message.businessId] = next;
    this.current.outbox.push({ ...message, sequence: next });
  }

  listOutbox(businessId: string): OutboxMessage[] {
    return this.current.outbox
      .filter((m) => m.businessId === businessId)
      .sort((a, b) => Number((a.sequence ?? 0n) - (b.sequence ?? 0n)));
  }

  peekOutbox(businessId: string, afterSequence?: bigint): OutboxMessage | undefined {
    const floor = afterSequence ?? 0n;
    return this.listOutbox(businessId).find((m) => (m.sequence ?? 0n) > floor);
  }

  // ---- parties ------------------------------------------------------------
  listParties(businessId: string): Party[] {
    return this.current.parties.filter((p) => p.businessId === businessId);
  }

  getParty(businessId: string, id: string): Party | undefined {
    return this.current.parties.find((p) => p.businessId === businessId && p.id === id);
  }

  insertParty(party: Party): void {
    this.current.parties.push(party);
  }

  updateParty(party: Party, expectedVersion: number): void {
    const index = this.current.parties.findIndex((p) => p.businessId === party.businessId && p.id === party.id);
    if (index < 0) throw domainError("NOT_FOUND", `Party ${party.id} not found`);
    if (this.current.parties[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Party ${party.id} version mismatch`);
    }
    this.current.parties[index] = party;
  }

  listBeneficiaries(businessId: string, partyId: string): BeneficiaryVersion[] {
    return this.current.beneficiaries.filter((b) => b.businessId === businessId && b.partyId === partyId);
  }

  getBeneficiary(businessId: string, id: string): BeneficiaryVersion | undefined {
    return this.current.beneficiaries.find((b) => b.businessId === businessId && b.id === id);
  }

  insertBeneficiary(beneficiary: BeneficiaryVersion): void {
    this.current.beneficiaries.push(beneficiary);
  }

  updateBeneficiary(beneficiary: BeneficiaryVersion): void {
    const index = this.current.beneficiaries.findIndex((b) => b.businessId === beneficiary.businessId && b.id === beneficiary.id);
    if (index < 0) throw domainError("NOT_FOUND", `Beneficiary ${beneficiary.id} not found`);
    this.current.beneficiaries[index] = beneficiary;
  }

  // ---- catalogue ----------------------------------------------------------
  listItems(businessId: string): Item[] {
    return this.current.items.filter((i) => i.businessId === businessId);
  }

  getItem(businessId: string, id: string): Item | undefined {
    return this.current.items.find((i) => i.businessId === businessId && i.id === id);
  }

  findItemBySku(businessId: string, sku: string): Item | undefined {
    return this.current.items.find((i) => i.businessId === businessId && i.sku === sku);
  }

  insertItem(item: Item): void {
    this.current.items.push(item);
  }

  updateItem(item: Item, expectedVersion: number): void {
    const index = this.current.items.findIndex((i) => i.businessId === item.businessId && i.id === item.id);
    if (index < 0) throw domainError("NOT_FOUND", `Item ${item.id} not found`);
    if (this.current.items[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Item ${item.id} version mismatch`);
    }
    this.current.items[index] = item;
  }

  listTaxCategories(businessId: string): TaxCategory[] {
    return this.current.taxCategories.filter((c) => c.businessId === businessId);
  }

  getTaxCategory(businessId: string, id: string): TaxCategory | undefined {
    return this.current.taxCategories.find((c) => c.businessId === businessId && c.id === id);
  }

  insertTaxCategory(category: TaxCategory): void {
    this.current.taxCategories.push(category);
  }

  listUnitConversions(businessId: string, itemId: string): UnitConversion[] {
    return this.current.unitConversions.filter((c) => c.businessId === businessId && c.itemId === itemId);
  }

  insertUnitConversion(conversion: UnitConversion): void {
    this.current.unitConversions.push(conversion);
  }

  // ---- tax ----------------------------------------------------------------
  listTaxRules(businessId: string): TaxRuleVersion[] {
    return this.current.taxRules.filter((r) => r.businessId === businessId);
  }

  getTaxRule(businessId: string, id: string): TaxRuleVersion | undefined {
    return this.current.taxRules.find((r) => r.businessId === businessId && r.id === id);
  }

  insertTaxRule(rule: TaxRuleVersion): void {
    this.current.taxRules.push(rule);
  }

  listTaxFacts(businessId: string): DocumentTaxFact[] {
    return this.current.taxFacts.filter((f) => f.businessId === businessId);
  }

  insertTaxFact(fact: DocumentTaxFact): void {
    this.current.taxFacts.push(fact);
  }

  listGstSnapshots(businessId: string): GstSnapshot[] {
    return this.current.gstSnapshots.filter((s) => s.businessId === businessId);
  }

  getGstSnapshot(businessId: string, id: string): GstSnapshot | undefined {
    return this.current.gstSnapshots.find((s) => s.businessId === businessId && s.id === id);
  }

  insertGstSnapshot(snapshot: GstSnapshot): void {
    this.current.gstSnapshots.push(snapshot);
  }

  updateGstSnapshot(snapshot: GstSnapshot): void {
    const index = this.current.gstSnapshots.findIndex(
      (s) => s.businessId === snapshot.businessId && s.id === snapshot.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `GST snapshot ${snapshot.id} not found`);
    this.current.gstSnapshots[index] = snapshot;
  }

  // ---- inventory ----------------------------------------------------------
  listLocations(businessId: string): StockLocation[] {
    return this.current.locations.filter((l) => l.businessId === businessId);
  }

  getLocation(businessId: string, id: string): StockLocation | undefined {
    return this.current.locations.find((l) => l.businessId === businessId && l.id === id);
  }

  insertLocation(location: StockLocation): void {
    this.current.locations.push(location);
  }

  getCosting(businessId: string, itemId: string, locationId: string): CostingRecord | undefined {
    return this.current.costing.find(
      (c) => c.businessId === businessId && c.itemId === itemId && c.locationId === locationId,
    );
  }

  listCosting(businessId: string): CostingRecord[] {
    return this.current.costing.filter((c) => c.businessId === businessId);
  }

  upsertCosting(record: CostingRecord): void {
    const index = this.current.costing.findIndex(
      (c) => c.businessId === record.businessId && c.itemId === record.itemId && c.locationId === record.locationId,
    );
    if (index >= 0) this.current.costing[index] = record;
    else this.current.costing.push(record);
  }

  listMovements(businessId: string): StockMovement[] {
    return this.current.movements.filter((m) => m.businessId === businessId);
  }

  hasMovementSource(businessId: string, source: StockMovementSource): boolean {
    return this.current.movements.some(
      (m) =>
        m.businessId === businessId &&
        m.source.kind === source.kind &&
        m.source.id === source.id &&
        m.source.action === source.action,
    );
  }

  insertMovement(movement: StockMovement): void {
    if (this.hasMovementSource(movement.businessId, movement.source)) {
      throw domainError(
        "DUPLICATE_POSTING",
        `Stock source ${movement.source.kind}/${movement.source.id} action "${movement.source.action}" already applied`,
      );
    }
    this.current.movements.push(movement);
  }

  // ---- sales --------------------------------------------------------------
  listInvoices(businessId: string): Invoice[] {
    return this.current.invoices.filter((i) => i.businessId === businessId);
  }

  getInvoice(businessId: string, id: string): Invoice | undefined {
    return this.current.invoices.find((i) => i.businessId === businessId && i.id === id);
  }

  findInvoiceByNumber(businessId: string, number: string): Invoice | undefined {
    return this.current.invoices.find((i) => i.businessId === businessId && i.number === number);
  }

  insertInvoice(invoice: Invoice): void {
    this.current.invoices.push(invoice);
  }

  insertInvoiceReplacingDraft(invoice: Invoice): void {
    const index = this.current.invoices.findIndex((i) => i.businessId === invoice.businessId && i.id === invoice.id);
    if (index < 0) throw domainError("NOT_FOUND", `Invoice ${invoice.id} not found`);
    this.current.invoices[index] = invoice;
  }

  updateInvoice(invoice: Invoice, expectedVersion: number): void {
    const index = this.current.invoices.findIndex((i) => i.businessId === invoice.businessId && i.id === invoice.id);
    if (index < 0) throw domainError("NOT_FOUND", `Invoice ${invoice.id} not found`);
    if (this.current.invoices[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Invoice ${invoice.id} version mismatch`);
    }
    this.current.invoices[index] = invoice;
  }

  hasInvoiceNumber(businessId: string, seriesId: string, number: string): boolean {
    return this.current.invoices.some(
      (i) => i.businessId === businessId && i.seriesId === seriesId && i.number === number,
    );
  }

  listSeries(businessId: string): DocumentSeries[] {
    return this.current.series.filter((s) => s.businessId === businessId);
  }

  getSeries(businessId: string, id: string): DocumentSeries | undefined {
    return this.current.series.find((s) => s.businessId === businessId && s.id === id);
  }

  upsertSeries(series: DocumentSeries): void {
    const index = this.current.series.findIndex((s) => s.businessId === series.businessId && s.id === series.id);
    if (index >= 0) this.current.series[index] = series;
    else this.current.series.push(series);
  }

  listCreditNotes(businessId: string): CreditNote[] {
    return this.current.creditNotes.filter((n) => n.businessId === businessId);
  }

  getCreditNote(businessId: string, id: string): CreditNote | undefined {
    return this.current.creditNotes.find((n) => n.businessId === businessId && n.id === id);
  }

  insertCreditNote(note: CreditNote): void {
    this.current.creditNotes.push(note);
  }

  // ---- purchasing ---------------------------------------------------------
  listPurchaseOrders(businessId: string): PurchaseOrder[] {
    return this.current.purchaseOrders.filter((o) => o.businessId === businessId);
  }

  getPurchaseOrder(businessId: string, id: string): PurchaseOrder | undefined {
    return this.current.purchaseOrders.find((o) => o.businessId === businessId && o.id === id);
  }

  insertPurchaseOrder(order: PurchaseOrder): void {
    this.current.purchaseOrders.push(order);
  }

  updatePurchaseOrder(order: PurchaseOrder, expectedVersion: number): void {
    const index = this.current.purchaseOrders.findIndex((o) => o.businessId === order.businessId && o.id === order.id);
    if (index < 0) throw domainError("NOT_FOUND", `Purchase order ${order.id} not found`);
    if (this.current.purchaseOrders[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Purchase order ${order.id} version mismatch`);
    }
    this.current.purchaseOrders[index] = order;
  }

  listBills(businessId: string): Bill[] {
    return this.current.bills.filter((b) => b.businessId === businessId);
  }

  getBill(businessId: string, id: string): Bill | undefined {
    return this.current.bills.find((b) => b.businessId === businessId && b.id === id);
  }

  insertBill(bill: Bill): void {
    this.current.bills.push(bill);
  }

  insertBillReplacingDraft(bill: Bill): void {
    const index = this.current.bills.findIndex((b) => b.businessId === bill.businessId && b.id === bill.id);
    if (index >= 0) this.current.bills[index] = bill;
    else this.current.bills.push(bill);
  }

  listSupplierAdjustments(businessId: string): SupplierAdjustment[] {
    return this.current.supplierAdjustments.filter((a) => a.businessId === businessId);
  }

  getSupplierAdjustment(businessId: string, id: string): SupplierAdjustment | undefined {
    return this.current.supplierAdjustments.find((a) => a.businessId === businessId && a.id === id);
  }

  insertSupplierAdjustment(adjustment: SupplierAdjustment): void {
    this.current.supplierAdjustments.push(adjustment);
  }

  listBillPayments(businessId: string): BillPayment[] {
    return this.current.billPayments.filter((p) => p.businessId === businessId);
  }

  getBillPayment(businessId: string, id: string): BillPayment | undefined {
    return this.current.billPayments.find((p) => p.businessId === businessId && p.id === id);
  }

  findBillPaymentByReference(businessId: string, reference: string): BillPayment | undefined {
    const needle = reference.trim().toLowerCase();
    return this.current.billPayments.find(
      (p) => p.businessId === businessId && p.reference?.trim().toLowerCase() === needle,
    );
  }

  insertBillPayment(payment: BillPayment): void {
    this.current.billPayments.push(payment);
  }

  listPurchaseReturns(businessId: string): PurchaseReturn[] {
    return this.current.purchaseReturns.filter((r) => r.businessId === businessId);
  }

  getPurchaseReturn(businessId: string, id: string): PurchaseReturn | undefined {
    return this.current.purchaseReturns.find((r) => r.businessId === businessId && r.id === id);
  }

  insertPurchaseReturn(returned: PurchaseReturn): void {
    this.current.purchaseReturns.push(returned);
  }

  // ---- banking ------------------------------------------------------------
  listBankAccounts(businessId: string): BankAccount[] {
    return this.current.bankAccounts.filter((a) => a.businessId === businessId);
  }

  getBankAccount(businessId: string, id: string): BankAccount | undefined {
    return this.current.bankAccounts.find((a) => a.businessId === businessId && a.id === id);
  }

  insertBankAccount(account: BankAccount): void {
    this.current.bankAccounts.push(account);
  }

  updateBankAccount(account: BankAccount): void {
    const index = this.current.bankAccounts.findIndex(
      (a) => a.businessId === account.businessId && a.id === account.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Bank account ${account.id} not found`);
    this.current.bankAccounts[index] = account;
  }

  listStatementImports(businessId: string): StatementImport[] {
    return this.current.statementImports.filter((i) => i.businessId === businessId);
  }

  findStatementImportByHash(businessId: string, contentHash: string): StatementImport | undefined {
    return this.current.statementImports.find(
      (i) => i.businessId === businessId && i.contentHash === contentHash,
    );
  }

  getStatementImport(businessId: string, id: string): StatementImport | undefined {
    return this.current.statementImports.find((i) => i.businessId === businessId && i.id === id);
  }

  insertStatementImport(batch: StatementImport): void {
    this.current.statementImports.push(batch);
  }

  listStatementRows(businessId: string, importId?: string): StatementRow[] {
    return this.current.statementRows.filter(
      (r) => r.businessId === businessId && (importId === undefined || r.importId === importId),
    );
  }

  getStatementRow(businessId: string, id: string): StatementRow | undefined {
    return this.current.statementRows.find((r) => r.businessId === businessId && r.id === id);
  }

  insertStatementRow(row: StatementRow): void {
    this.current.statementRows.push(row);
  }

  updateStatementRow(row: StatementRow): void {
    const index = this.current.statementRows.findIndex(
      (r) => r.businessId === row.businessId && r.id === row.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Statement row ${row.id} not found`);
    this.current.statementRows[index] = row;
  }

  // ---- payments -----------------------------------------------------------
  listPaymentRequests(businessId: string): PaymentRequest[] {
    return this.current.paymentRequests.filter((p) => p.businessId === businessId);
  }

  getPaymentRequest(businessId: string, id: string): PaymentRequest | undefined {
    return this.current.paymentRequests.find((p) => p.businessId === businessId && p.id === id);
  }

  insertPaymentRequest(request: PaymentRequest): void {
    this.current.paymentRequests.push(request);
  }

  updatePaymentRequest(request: PaymentRequest): void {
    const index = this.current.paymentRequests.findIndex((p) => p.businessId === request.businessId && p.id === request.id);
    if (index >= 0) this.current.paymentRequests[index] = request;
  }

  listReceipts(businessId: string): Receipt[] {
    return this.current.receipts.filter((r) => r.businessId === businessId);
  }

  getReceipt(businessId: string, id: string): Receipt | undefined {
    return this.current.receipts.find((r) => r.businessId === businessId && r.id === id);
  }

  findReceiptByProviderPaymentId(
    businessId: string,
    providerAccountId: string,
    providerPaymentId: string,
  ): Receipt | undefined {
    return this.current.receipts.find(
      (r) =>
        r.businessId === businessId &&
        r.providerAccountId === providerAccountId &&
        r.providerPaymentId === providerPaymentId,
    );
  }

  insertReceipt(receipt: Receipt): void {
    this.current.receipts.push(receipt);
  }

  updateReceipt(receipt: Receipt): void {
    const index = this.current.receipts.findIndex((r) => r.businessId === receipt.businessId && r.id === receipt.id);
    if (index >= 0) this.current.receipts[index] = receipt;
  }

  listAllocations(businessId: string): Allocation[] {
    return this.current.allocations.filter((a) => a.businessId === businessId);
  }

  getAllocation(businessId: string, id: string): Allocation | undefined {
    return this.current.allocations.find((a) => a.businessId === businessId && a.id === id);
  }

  insertAllocation(allocation: Allocation): void {
    this.current.allocations.push(allocation);
  }

  updateAllocation(allocation: Allocation): void {
    const index = this.current.allocations.findIndex((a) => a.businessId === allocation.businessId && a.id === allocation.id);
    if (index >= 0) this.current.allocations[index] = allocation;
  }

  listRefunds(businessId: string): Refund[] {
    return this.current.refunds.filter((r) => r.businessId === businessId);
  }

  insertRefund(refund: Refund): void {
    this.current.refunds.push(refund);
  }

  listSettlements(businessId: string): Settlement[] {
    return this.current.settlements.filter((s) => s.businessId === businessId);
  }

  findSettlementByReference(businessId: string, reference: string): Settlement | undefined {
    const needle = reference.trim().toLowerCase();
    return this.current.settlements.find(
      (s) => s.businessId === businessId && s.reference?.trim().toLowerCase() === needle,
    );
  }

  insertSettlement(settlement: Settlement): void {
    this.current.settlements.push(settlement);
  }

  listPayoutProposals(businessId: string): PayoutProposal[] {
    return this.current.payoutProposals.filter((p) => p.businessId === businessId);
  }

  insertPayoutProposal(proposal: PayoutProposal): void {
    this.current.payoutProposals.push(proposal);
  }

  listPayoutAttempts(businessId: string): PayoutAttempt[] {
    return this.current.payoutAttempts.filter((a) => a.businessId === businessId);
  }

  insertPayoutAttempt(attempt: PayoutAttempt): void {
    this.current.payoutAttempts.push(attempt);
  }

  // ---- opening items ------------------------------------------------------
  listOpeningItems(businessId: string): OpeningItem[] {
    return this.current.openingItems.filter((i) => i.businessId === businessId);
  }

  insertOpeningItem(item: OpeningItem): void {
    this.current.openingItems.push(item);
  }

  hasOpeningBalances(businessId: string): boolean {
    return this.current.openingPosted.has(businessId);
  }

  markOpeningBalancesPosted(businessId: string): void {
    this.current.openingPosted.add(businessId);
  }

  // ---- idempotency --------------------------------------------------------
  getRecord(businessId: string, operation: string, key: string): IdempotencyRecord | undefined {
    return this.current.idempotency.find(
      (r) => r.businessId === businessId && r.operation === operation && r.key === key,
    );
  }

  putRecord(record: IdempotencyRecord): void {
    const index = this.current.idempotency.findIndex(
      (r) => r.businessId === record.businessId && r.operation === record.operation && r.key === record.key,
    );
    if (index >= 0) this.current.idempotency[index] = record;
    else this.current.idempotency.push(record);
  }
}
