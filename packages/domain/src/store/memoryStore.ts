import { domainError } from "../errors.js";
import { newId } from "../ids.js";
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
import type {
  Batch,
  BatchCostingRecord,
  CostingRecord,
  ReservationStatus,
  StockLocation,
  StockMovement,
  StockMovementSource,
  StockReservation,
  StockTransfer,
} from "../inventory/types.js";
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

/**
 * Every persistence operation the in-memory store can emit. The workspace
 * repository in `@finos/database` maps exactly these ops to normalized SQL;
 * any op without a mapper must throw (strict mode) so a write is never
 * silently lost on restart.
 */
export type ChangeOp =
  | "accounts_seed"
  | "period_upsert"
  | "journal_insert"
  | "audit_insert"
  | "outbox_insert"
  | "party_insert"
  | "party_update"
  | "beneficiary_insert"
  | "beneficiary_update"
  | "item_insert"
  | "item_update"
  | "tax_category_insert"
  | "unit_conversion_insert"
  | "tax_rule_insert"
  | "tax_fact_insert"
  | "gst_snapshot_insert"
  | "gst_snapshot_update"
  | "location_insert"
  | "location_update"
  | "costing_upsert"
  | "batch_insert"
  | "batch_update"
  | "batch_costing_upsert"
  | "stock_reservation_insert"
  | "stock_reservation_update"
  | "stock_transfer_insert"
  | "stock_transfer_update"
  | "movement_insert"
  | "invoice_insert"
  | "invoice_update"
  | "series_upsert"
  | "credit_note_insert"
  | "purchase_order_insert"
  | "purchase_order_update"
  | "bill_insert"
  | "supplier_adjustment_insert"
  | "bill_payment_insert"
  | "purchase_return_insert"
  | "bank_account_insert"
  | "bank_account_update"
  | "statement_import_insert"
  | "statement_row_insert"
  | "statement_row_update"
  | "payment_request_insert"
  | "payment_request_update"
  | "receipt_insert"
  | "receipt_update"
  | "allocation_insert"
  | "allocation_update"
  | "refund_insert"
  | "settlement_insert"
  | "payout_proposal_insert"
  | "payout_attempt_insert"
  | "opening_item_insert"
  | "idempotency_put";

/** A single write the store must persist. `record` carries the domain object. */
export interface StoreChange {
  op: ChangeOp;
  record: unknown;
}

export interface MemoryState {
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
  batches: Batch[];
  batchCostings: BatchCostingRecord[];
  stockReservations: StockReservation[];
  stockTransfers: StockTransfer[];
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

/** Copy state containers for a transaction; records are immutable once owned. */
function copyGeneration(state: MemoryState): MemoryState {
  const collections = Object.fromEntries(
    Object.entries(state).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]),
  );
  return {
    ...collections,
    outboxSequence: { ...state.outboxSequence },
    openingPosted: new Set(state.openingPosted),
  } as MemoryState;
}

export type { JournalSource };

/**
 * In-memory store implementing every domain port. Used for tests and local
 * runs. It stages writes behind `begin`/`commit`/`rollback` and enforces the
 * same invariants the Postgres store enforces: source/action financial
 * uniqueness, journal immutability (no update API), and optimistic-version
 * conflicts on mutable records.
 *
 * Every write method appends a {@link StoreChange} to an internal change log.
 * The workspace repository drains this log after each command and flushes it
 * to Postgres (write-through), so reads can stay in memory while persistence
 * remains complete and strict.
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
  /** Append-only change log, drained by the persistence layer after a command. */
  private changes: StoreChange[] = [];
  /** Snapshot of `changes.length` at `begin()`; rollback truncates back to it. */
  private changeBase = 0;
  /** When true, write methods skip `recordChange` (used by `hydrate`). */
  private suppressLog = false;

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
      batches: [],
      batchCostings: [],
      stockReservations: [],
      stockTransfers: [],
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

  // ---- change log ---------------------------------------------------------
  private recordChange(op: ChangeOp, record: unknown): void {
    if (this.suppressLog) return;
    this.changes.push({ op, record: deepClone(record) });
  }

  /** Return and clear the accumulated change log. */
  drainChanges(): StoreChange[] {
    const out = deepClone(this.changes);
    this.changes = [];
    this.changeBase = 0;
    return out;
  }

  /** Number of un-drained changes (for coverage checks and debugging). */
  pendingChangeCount(): number {
    return this.changes.length;
  }

  /**
   * Replace the entire working set, e.g. when the workspace repository hydrates
   * the store from Postgres. No change log is emitted. Derived indexes
   * (outbox sequence, opening-posted flag) are rebuilt from the records.
   */
  hydrate(state: MemoryState): void {
    const cloned = deepClone(state);
    cloned.locations = cloned.locations ?? [];
    cloned.costing = cloned.costing ?? [];
    cloned.movements = cloned.movements ?? [];
    cloned.batches = cloned.batches ?? [];
    cloned.batchCostings = cloned.batchCostings ?? [];
    cloned.stockReservations = cloned.stockReservations ?? [];
    cloned.stockTransfers = cloned.stockTransfers ?? [];
    cloned.outboxSequence = {};
    for (const message of cloned.outbox) {
      const sequence = message.sequence ?? 0n;
      if (sequence > (cloned.outboxSequence[message.businessId] ?? 0n)) {
        cloned.outboxSequence[message.businessId] = sequence;
      }
    }
    cloned.openingPosted = new Set<string>();
    for (const journal of cloned.journals) {
      if (journal.source.kind === "OPENING_BALANCE") cloned.openingPosted.add(journal.businessId);
    }
    this.state = cloned;
    this.staged = undefined;
    this.changes = [];
    this.changeBase = 0;
  }

  // ---- transactions -------------------------------------------------------
  begin(): void {
    if (this.staged) throw new Error("Transaction already active");
    // Inputs and accessor results are detached, making stored domain records
    // immutable while owned by the store. Copy collection shells, not records.
    this.staged = copyGeneration(this.state);
    this.changeBase = this.changes.length;
  }

  commit(): void {
    if (!this.staged) throw new Error("No active transaction");
    this.state = this.staged;
    this.staged = undefined;
    this.changeBase = 0;
  }

  rollback(): void {
    if (!this.staged) throw new Error("No active transaction");
    this.staged = undefined;
    // Discard changes recorded during the aborted transaction.
    this.changes.length = this.changeBase;
    this.changeBase = 0;
  }

  private get current(): MemoryState {
    return this.staged ?? this.state;
  }

  /** Read-only copy for server adapters; callers cannot mutate the working set. */
  snapshot(): MemoryState {
    return deepClone(this.current);
  }

  // ---- accounts -----------------------------------------------------------
  seedAccounts(accounts: Account[]): void {
    for (const account of accounts) {
      const existing = this.current.accounts.find(
        (a) => a.businessId === account.businessId && a.code === account.code,
      );
      if (existing) throw domainError("VALIDATION_ERROR", `Account ${account.code} already exists`);
      this.current.accounts.push(deepClone(account));
    }
    this.recordChange("accounts_seed", accounts);
  }

  listAccounts(businessId: string): Account[] {
    return deepClone(this.current.accounts.filter((a) => a.businessId === businessId));
  }

  getAccount(businessId: string, code: string): Account | undefined {
    return deepClone(this.current.accounts.find((a) => a.businessId === businessId && a.code === code));
  }

  // ---- periods ------------------------------------------------------------
  listPeriods(businessId: string): AccountingPeriod[] {
    return deepClone(this.current.periods.filter((p) => p.businessId === businessId));
  }

  getPeriod(businessId: string, periodKey: string): AccountingPeriod | undefined {
    return deepClone(this.current.periods.find((p) => p.businessId === businessId && p.periodKey === periodKey));
  }

  upsertPeriod(period: AccountingPeriod): void {
    const index = this.current.periods.findIndex(
      (p) => p.businessId === period.businessId && p.periodKey === period.periodKey,
    );
    if (index >= 0) this.current.periods[index] = deepClone(period);
    else this.current.periods.push(deepClone(period));
    this.recordChange("period_upsert", period);
  }

  isPeriodClosed(businessId: string, periodKey: string): boolean {
    return this.getPeriod(businessId, periodKey)?.status === "CLOSED";
  }

  // ---- journals -----------------------------------------------------------
  getJournal(businessId: string, id: string): Journal | undefined {
    return deepClone(this.current.journals.find((j) => j.businessId === businessId && j.id === id));
  }

  listJournals(businessId: string): Journal[] {
    return deepClone(this.current.journals.filter((j) => j.businessId === businessId));
  }

  listJournalLines(businessId: string): Array<Journal["lines"][number] & { journalId: string; effectiveDate: string; periodKey: string }> {
    return deepClone(this.current.journals
      .filter((j) => j.businessId === businessId)
      .flatMap((j) =>
        j.lines.map((line) => ({
          ...line,
          journalId: j.id,
          effectiveDate: j.effectiveDate,
          periodKey: j.periodKey,
        })),
      ));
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
    this.current.journals.push(deepClone(journal));
    this.recordChange("journal_insert", journal);
  }

  // ---- audit --------------------------------------------------------------
  appendAudit(event: AuditEvent): void {
    this.current.audit.push(deepClone(event));
    this.recordChange("audit_insert", event);
  }

  listAudit(businessId: string, targetType?: string, targetId?: string): AuditEvent[] {
    return deepClone(this.current.audit.filter(
      (e) =>
        e.businessId === businessId &&
        (targetType === undefined || e.targetType === targetType) &&
        (targetId === undefined || e.targetId === targetId),
    ));
  }

  // ---- outbox -------------------------------------------------------------
  appendOutbox(message: OutboxMessage): void {
    const next = (this.current.outboxSequence[message.businessId] ?? 0n) + 1n;
    this.current.outboxSequence[message.businessId] = next;
    this.current.outbox.push(deepClone({ ...message, sequence: next }));
    this.recordChange("outbox_insert", this.current.outbox[this.current.outbox.length - 1]);
  }

  listOutbox(businessId: string): OutboxMessage[] {
    return deepClone(this.current.outbox
      .filter((m) => m.businessId === businessId)
      .sort((a, b) => Number((a.sequence ?? 0n) - (b.sequence ?? 0n))));
  }

  peekOutbox(businessId: string, afterSequence?: bigint): OutboxMessage | undefined {
    const floor = afterSequence ?? 0n;
    return this.listOutbox(businessId).find((m) => (m.sequence ?? 0n) > floor);
  }

  // ---- parties ------------------------------------------------------------
  listParties(businessId: string): Party[] {
    return deepClone(this.current.parties.filter((p) => p.businessId === businessId));
  }

  getParty(businessId: string, id: string): Party | undefined {
    return deepClone(this.current.parties.find((p) => p.businessId === businessId && p.id === id));
  }

  insertParty(party: Party): void {
    this.current.parties.push(deepClone(party));
    this.recordChange("party_insert", party);
  }

  updateParty(party: Party, expectedVersion: number): void {
    const index = this.current.parties.findIndex((p) => p.businessId === party.businessId && p.id === party.id);
    if (index < 0) throw domainError("NOT_FOUND", `Party ${party.id} not found`);
    if (this.current.parties[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Party ${party.id} version mismatch`);
    }
    this.current.parties[index] = deepClone(party);
    this.recordChange("party_update", party);
  }

  listBeneficiaries(businessId: string, partyId: string): BeneficiaryVersion[] {
    return deepClone(this.current.beneficiaries.filter((b) => b.businessId === businessId && b.partyId === partyId));
  }

  getBeneficiary(businessId: string, id: string): BeneficiaryVersion | undefined {
    return deepClone(this.current.beneficiaries.find((b) => b.businessId === businessId && b.id === id));
  }

  insertBeneficiary(beneficiary: BeneficiaryVersion): void {
    this.current.beneficiaries.push(deepClone(beneficiary));
    this.recordChange("beneficiary_insert", beneficiary);
  }

  updateBeneficiary(beneficiary: BeneficiaryVersion): void {
    const index = this.current.beneficiaries.findIndex((b) => b.businessId === beneficiary.businessId && b.id === beneficiary.id);
    if (index < 0) throw domainError("NOT_FOUND", `Beneficiary ${beneficiary.id} not found`);
    this.current.beneficiaries[index] = deepClone(beneficiary);
    this.recordChange("beneficiary_update", beneficiary);
  }

  // ---- catalogue ----------------------------------------------------------
  listItems(businessId: string): Item[] {
    return deepClone(this.current.items.filter((i) => i.businessId === businessId));
  }

  getItem(businessId: string, id: string): Item | undefined {
    return deepClone(this.current.items.find((i) => i.businessId === businessId && i.id === id));
  }

  findItemBySku(businessId: string, sku: string): Item | undefined {
    return deepClone(this.current.items.find((i) => i.businessId === businessId && i.sku === sku));
  }

  insertItem(item: Item): void {
    this.current.items.push(deepClone(item));
    this.recordChange("item_insert", item);
  }

  updateItem(item: Item, expectedVersion: number): void {
    const index = this.current.items.findIndex((i) => i.businessId === item.businessId && i.id === item.id);
    if (index < 0) throw domainError("NOT_FOUND", `Item ${item.id} not found`);
    if (this.current.items[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Item ${item.id} version mismatch`);
    }
    this.current.items[index] = deepClone(item);
    this.recordChange("item_update", item);
  }

  listTaxCategories(businessId: string): TaxCategory[] {
    return deepClone(this.current.taxCategories.filter((c) => c.businessId === businessId));
  }

  getTaxCategory(businessId: string, id: string): TaxCategory | undefined {
    return deepClone(this.current.taxCategories.find((c) => c.businessId === businessId && c.id === id));
  }

  insertTaxCategory(category: TaxCategory): void {
    this.current.taxCategories.push(deepClone(category));
    this.recordChange("tax_category_insert", category);
  }

  listUnitConversions(businessId: string, itemId: string): UnitConversion[] {
    return deepClone(this.current.unitConversions.filter((c) => c.businessId === businessId && c.itemId === itemId));
  }

  insertUnitConversion(conversion: UnitConversion): void {
    this.current.unitConversions.push(deepClone(conversion));
    this.recordChange("unit_conversion_insert", conversion);
  }

  // ---- tax ----------------------------------------------------------------
  listTaxRules(businessId: string): TaxRuleVersion[] {
    return deepClone(this.current.taxRules.filter((r) => r.businessId === businessId));
  }

  getTaxRule(businessId: string, id: string): TaxRuleVersion | undefined {
    return deepClone(this.current.taxRules.find((r) => r.businessId === businessId && r.id === id));
  }

  insertTaxRule(rule: TaxRuleVersion): void {
    this.current.taxRules.push(deepClone(rule));
    this.recordChange("tax_rule_insert", rule);
  }

  listTaxFacts(businessId: string): DocumentTaxFact[] {
    return deepClone(this.current.taxFacts.filter((f) => f.businessId === businessId));
  }

  insertTaxFact(fact: DocumentTaxFact): void {
    // Assign identity before the fact enters the change log so memory, the
    // change log and Postgres all reference the same append-only source fact.
    fact = deepClone(fact);
    if (fact.id === undefined) fact.id = newId("tax_fact");
    this.current.taxFacts.push(fact);
    this.recordChange("tax_fact_insert", fact);
  }

  listGstSnapshots(businessId: string): GstSnapshot[] {
    return deepClone(this.current.gstSnapshots.filter((s) => s.businessId === businessId));
  }

  getGstSnapshot(businessId: string, id: string): GstSnapshot | undefined {
    return deepClone(this.current.gstSnapshots.find((s) => s.businessId === businessId && s.id === id));
  }

  insertGstSnapshot(snapshot: GstSnapshot): void {
    this.current.gstSnapshots.push(deepClone(snapshot));
    this.recordChange("gst_snapshot_insert", snapshot);
  }

  updateGstSnapshot(snapshot: GstSnapshot): void {
    const index = this.current.gstSnapshots.findIndex(
      (s) => s.businessId === snapshot.businessId && s.id === snapshot.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `GST snapshot ${snapshot.id} not found`);
    this.current.gstSnapshots[index] = deepClone(snapshot);
    this.recordChange("gst_snapshot_update", snapshot);
  }

  // ---- inventory ----------------------------------------------------------
  listLocations(businessId: string): StockLocation[] {
    return deepClone(this.current.locations.filter((l) => l.businessId === businessId));
  }

  getLocation(businessId: string, id: string): StockLocation | undefined {
    return deepClone(this.current.locations.find((l) => l.businessId === businessId && l.id === id));
  }

  getDefaultLocation(businessId: string): StockLocation | undefined {
    return deepClone(
      this.current.locations.find((l) => l.businessId === businessId && l.active && l.isDefault) ??
      this.current.locations.find((l) => l.businessId === businessId && l.active)
    );
  }

  insertLocation(location: StockLocation): void {
    this.current.locations.push(deepClone(location));
    this.recordChange("location_insert", location);
  }

  updateLocation(location: StockLocation): void {
    const index = this.current.locations.findIndex(
      (l) => l.businessId === location.businessId && l.id === location.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Location ${location.id} not found`);
    this.current.locations[index] = deepClone(location);
    this.recordChange("location_update", location);
  }

  getCosting(businessId: string, itemId: string, locationId: string): CostingRecord | undefined {
    return deepClone(this.current.costing.find(
      (c) => c.businessId === businessId && c.itemId === itemId && c.locationId === locationId,
    ));
  }

  listCosting(businessId: string): CostingRecord[] {
    return deepClone(this.current.costing.filter((c) => c.businessId === businessId));
  }

  upsertCosting(record: CostingRecord): void {
    const index = this.current.costing.findIndex(
      (c) => c.businessId === record.businessId && c.itemId === record.itemId && c.locationId === record.locationId,
    );
    if (index >= 0) this.current.costing[index] = deepClone(record);
    else this.current.costing.push(deepClone(record));
    this.recordChange("costing_upsert", record);
  }

  getBatch(businessId: string, id: string): Batch | undefined {
    return deepClone(this.current.batches.find((b) => b.businessId === businessId && b.id === id));
  }

  findBatchByNumber(businessId: string, itemId: string, batchNumber: string): Batch | undefined {
    return deepClone(this.current.batches.find(
      (b) => b.businessId === businessId && b.itemId === itemId && b.batchNumber === batchNumber,
    ));
  }

  listBatches(businessId: string, itemId?: string): Batch[] {
    return deepClone(this.current.batches.filter(
      (b) => b.businessId === businessId && (!itemId || b.itemId === itemId),
    ));
  }

  insertBatch(batch: Batch): void {
    this.current.batches.push(deepClone(batch));
    this.recordChange("batch_insert", batch);
  }

  updateBatch(batch: Batch): void {
    const index = this.current.batches.findIndex(
      (b) => b.businessId === batch.businessId && b.id === batch.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Batch ${batch.id} not found`);
    this.current.batches[index] = deepClone(batch);
    this.recordChange("batch_update", batch);
  }

  getBatchCosting(businessId: string, itemId: string, locationId: string, batchId: string): BatchCostingRecord | undefined {
    return deepClone(this.current.batchCostings.find(
      (c) => c.businessId === businessId && c.itemId === itemId && c.locationId === locationId && c.batchId === batchId,
    ));
  }

  listBatchCostings(businessId: string, filter?: { itemId?: string; locationId?: string; batchId?: string }): BatchCostingRecord[] {
    return deepClone(this.current.batchCostings.filter(
      (c) =>
        c.businessId === businessId &&
        (!filter?.itemId || c.itemId === filter.itemId) &&
        (!filter?.locationId || c.locationId === filter.locationId) &&
        (!filter?.batchId || c.batchId === filter.batchId),
    ));
  }

  upsertBatchCosting(record: BatchCostingRecord): void {
    const index = this.current.batchCostings.findIndex(
      (c) =>
        c.businessId === record.businessId &&
        c.itemId === record.itemId &&
        c.locationId === record.locationId &&
        c.batchId === record.batchId,
    );
    if (index >= 0) this.current.batchCostings[index] = deepClone(record);
    else this.current.batchCostings.push(deepClone(record));
    this.recordChange("batch_costing_upsert", record);
  }

  getReservation(businessId: string, id: string): StockReservation | undefined {
    return deepClone(this.current.stockReservations.find((r) => r.businessId === businessId && r.id === id));
  }

  listReservations(businessId: string, filter?: { itemId?: string; locationId?: string; status?: ReservationStatus }): StockReservation[] {
    return deepClone(this.current.stockReservations.filter(
      (r) =>
        r.businessId === businessId &&
        (!filter?.itemId || r.itemId === filter.itemId) &&
        (!filter?.locationId || r.locationId === filter.locationId) &&
        (!filter?.status || r.status === filter.status),
    ));
  }

  insertReservation(reservation: StockReservation): void {
    this.current.stockReservations.push(deepClone(reservation));
    this.recordChange("stock_reservation_insert", reservation);
  }

  updateReservation(reservation: StockReservation): void {
    const index = this.current.stockReservations.findIndex(
      (r) => r.businessId === reservation.businessId && r.id === reservation.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Reservation ${reservation.id} not found`);
    this.current.stockReservations[index] = deepClone(reservation);
    this.recordChange("stock_reservation_update", reservation);
  }

  getTransfer(businessId: string, id: string): StockTransfer | undefined {
    return deepClone(this.current.stockTransfers.find((t) => t.businessId === businessId && t.id === id));
  }

  listTransfers(businessId: string): StockTransfer[] {
    return deepClone(this.current.stockTransfers.filter((t) => t.businessId === businessId));
  }

  insertTransfer(transfer: StockTransfer): void {
    this.current.stockTransfers.push(deepClone(transfer));
    this.recordChange("stock_transfer_insert", transfer);
  }

  updateTransfer(transfer: StockTransfer): void {
    const index = this.current.stockTransfers.findIndex(
      (t) => t.businessId === transfer.businessId && t.id === transfer.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Transfer ${transfer.id} not found`);
    this.current.stockTransfers[index] = deepClone(transfer);
    this.recordChange("stock_transfer_update", transfer);
  }

  listMovements(businessId: string): StockMovement[] {
    return deepClone(this.current.movements.filter((m) => m.businessId === businessId));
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
    this.current.movements.push(deepClone(movement));
    this.recordChange("movement_insert", movement);
  }

  // ---- sales --------------------------------------------------------------
  listInvoices(businessId: string): Invoice[] {
    return deepClone(this.current.invoices.filter((i) => i.businessId === businessId));
  }

  getInvoice(businessId: string, id: string): Invoice | undefined {
    return deepClone(this.current.invoices.find((i) => i.businessId === businessId && i.id === id));
  }

  findInvoiceByNumber(businessId: string, number: string): Invoice | undefined {
    return deepClone(this.current.invoices.find((i) => i.businessId === businessId && i.number === number));
  }

  insertInvoice(invoice: Invoice): void {
    this.current.invoices.push(deepClone(invoice));
    this.recordChange("invoice_insert", invoice);
  }

  insertInvoiceReplacingDraft(invoice: Invoice): void {
    const index = this.current.invoices.findIndex((i) => i.businessId === invoice.businessId && i.id === invoice.id);
    if (index < 0) throw domainError("NOT_FOUND", `Invoice ${invoice.id} not found`);
    this.current.invoices[index] = deepClone(invoice);
    this.recordChange("invoice_update", invoice);
  }

  updateInvoice(invoice: Invoice, expectedVersion: number): void {
    const index = this.current.invoices.findIndex((i) => i.businessId === invoice.businessId && i.id === invoice.id);
    if (index < 0) throw domainError("NOT_FOUND", `Invoice ${invoice.id} not found`);
    if (this.current.invoices[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Invoice ${invoice.id} version mismatch`);
    }
    this.current.invoices[index] = deepClone(invoice);
    this.recordChange("invoice_update", invoice);
  }

  hasInvoiceNumber(businessId: string, seriesId: string, number: string): boolean {
    return this.current.invoices.some(
      (i) => i.businessId === businessId && i.seriesId === seriesId && i.number === number,
    );
  }

  listSeries(businessId: string): DocumentSeries[] {
    return deepClone(this.current.series.filter((s) => s.businessId === businessId));
  }

  getSeries(businessId: string, id: string): DocumentSeries | undefined {
    return deepClone(this.current.series.find((s) => s.businessId === businessId && s.id === id));
  }

  upsertSeries(series: DocumentSeries): void {
    const index = this.current.series.findIndex((s) => s.businessId === series.businessId && s.id === series.id);
    if (index >= 0) this.current.series[index] = deepClone(series);
    else this.current.series.push(deepClone(series));
    this.recordChange("series_upsert", series);
  }

  listCreditNotes(businessId: string): CreditNote[] {
    return deepClone(this.current.creditNotes.filter((n) => n.businessId === businessId));
  }

  getCreditNote(businessId: string, id: string): CreditNote | undefined {
    return deepClone(this.current.creditNotes.find((n) => n.businessId === businessId && n.id === id));
  }

  insertCreditNote(note: CreditNote): void {
    this.current.creditNotes.push(deepClone(note));
    this.recordChange("credit_note_insert", note);
  }

  // ---- purchasing ---------------------------------------------------------
  listPurchaseOrders(businessId: string): PurchaseOrder[] {
    return deepClone(this.current.purchaseOrders.filter((o) => o.businessId === businessId));
  }

  getPurchaseOrder(businessId: string, id: string): PurchaseOrder | undefined {
    return deepClone(this.current.purchaseOrders.find((o) => o.businessId === businessId && o.id === id));
  }

  insertPurchaseOrder(order: PurchaseOrder): void {
    this.current.purchaseOrders.push(deepClone(order));
    this.recordChange("purchase_order_insert", order);
  }

  updatePurchaseOrder(order: PurchaseOrder, expectedVersion: number): void {
    const index = this.current.purchaseOrders.findIndex((o) => o.businessId === order.businessId && o.id === order.id);
    if (index < 0) throw domainError("NOT_FOUND", `Purchase order ${order.id} not found`);
    if (this.current.purchaseOrders[index]!.version !== expectedVersion) {
      throw domainError("VERSION_CONFLICT", `Purchase order ${order.id} version mismatch`);
    }
    this.current.purchaseOrders[index] = deepClone(order);
    this.recordChange("purchase_order_update", order);
  }

  listBills(businessId: string): Bill[] {
    return deepClone(this.current.bills.filter((b) => b.businessId === businessId));
  }

  getBill(businessId: string, id: string): Bill | undefined {
    return deepClone(this.current.bills.find((b) => b.businessId === businessId && b.id === id));
  }

  insertBill(bill: Bill): void {
    this.current.bills.push(deepClone(bill));
    this.recordChange("bill_insert", bill);
  }

  insertBillReplacingDraft(bill: Bill): void {
    const index = this.current.bills.findIndex((b) => b.businessId === bill.businessId && b.id === bill.id);
    if (index >= 0) this.current.bills[index] = deepClone(bill);
    else this.current.bills.push(deepClone(bill));
    this.recordChange("bill_insert", bill);
  }

  listSupplierAdjustments(businessId: string): SupplierAdjustment[] {
    return deepClone(this.current.supplierAdjustments.filter((a) => a.businessId === businessId));
  }

  getSupplierAdjustment(businessId: string, id: string): SupplierAdjustment | undefined {
    return deepClone(this.current.supplierAdjustments.find((a) => a.businessId === businessId && a.id === id));
  }

  insertSupplierAdjustment(adjustment: SupplierAdjustment): void {
    this.current.supplierAdjustments.push(deepClone(adjustment));
    this.recordChange("supplier_adjustment_insert", adjustment);
  }

  listBillPayments(businessId: string): BillPayment[] {
    return deepClone(this.current.billPayments.filter((p) => p.businessId === businessId));
  }

  getBillPayment(businessId: string, id: string): BillPayment | undefined {
    return deepClone(this.current.billPayments.find((p) => p.businessId === businessId && p.id === id));
  }

  findBillPaymentByReference(businessId: string, reference: string): BillPayment | undefined {
    const needle = reference.trim().toLowerCase();
    return deepClone(this.current.billPayments.find(
      (p) => p.businessId === businessId && p.reference?.trim().toLowerCase() === needle,
    ));
  }

  insertBillPayment(payment: BillPayment): void {
    this.current.billPayments.push(deepClone(payment));
    this.recordChange("bill_payment_insert", payment);
  }

  listPurchaseReturns(businessId: string): PurchaseReturn[] {
    return deepClone(this.current.purchaseReturns.filter((r) => r.businessId === businessId));
  }

  getPurchaseReturn(businessId: string, id: string): PurchaseReturn | undefined {
    return deepClone(this.current.purchaseReturns.find((r) => r.businessId === businessId && r.id === id));
  }

  insertPurchaseReturn(returned: PurchaseReturn): void {
    this.current.purchaseReturns.push(deepClone(returned));
    this.recordChange("purchase_return_insert", returned);
  }

  // ---- banking ------------------------------------------------------------
  listBankAccounts(businessId: string): BankAccount[] {
    return deepClone(this.current.bankAccounts.filter((a) => a.businessId === businessId));
  }

  getBankAccount(businessId: string, id: string): BankAccount | undefined {
    return deepClone(this.current.bankAccounts.find((a) => a.businessId === businessId && a.id === id));
  }

  insertBankAccount(account: BankAccount): void {
    this.current.bankAccounts.push(deepClone(account));
    this.recordChange("bank_account_insert", account);
  }

  updateBankAccount(account: BankAccount): void {
    const index = this.current.bankAccounts.findIndex(
      (a) => a.businessId === account.businessId && a.id === account.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Bank account ${account.id} not found`);
    this.current.bankAccounts[index] = deepClone(account);
    this.recordChange("bank_account_update", account);
  }

  listStatementImports(businessId: string): StatementImport[] {
    return deepClone(this.current.statementImports.filter((i) => i.businessId === businessId));
  }

  findStatementImportByHash(businessId: string, contentHash: string): StatementImport | undefined {
    return deepClone(this.current.statementImports.find(
      (i) => i.businessId === businessId && i.contentHash === contentHash,
    ));
  }

  getStatementImport(businessId: string, id: string): StatementImport | undefined {
    return deepClone(this.current.statementImports.find((i) => i.businessId === businessId && i.id === id));
  }

  insertStatementImport(batch: StatementImport): void {
    this.current.statementImports.push(deepClone(batch));
    this.recordChange("statement_import_insert", batch);
  }

  listStatementRows(businessId: string, importId?: string): StatementRow[] {
    return deepClone(this.current.statementRows.filter(
      (r) => r.businessId === businessId && (importId === undefined || r.importId === importId),
    ));
  }

  getStatementRow(businessId: string, id: string): StatementRow | undefined {
    return deepClone(this.current.statementRows.find((r) => r.businessId === businessId && r.id === id));
  }

  insertStatementRow(row: StatementRow): void {
    this.current.statementRows.push(deepClone(row));
    this.recordChange("statement_row_insert", row);
  }

  updateStatementRow(row: StatementRow): void {
    const index = this.current.statementRows.findIndex(
      (r) => r.businessId === row.businessId && r.id === row.id,
    );
    if (index < 0) throw domainError("NOT_FOUND", `Statement row ${row.id} not found`);
    this.current.statementRows[index] = deepClone(row);
    this.recordChange("statement_row_update", row);
  }

  // ---- payments -----------------------------------------------------------
  listPaymentRequests(businessId: string): PaymentRequest[] {
    return deepClone(this.current.paymentRequests.filter((p) => p.businessId === businessId));
  }

  getPaymentRequest(businessId: string, id: string): PaymentRequest | undefined {
    return deepClone(this.current.paymentRequests.find((p) => p.businessId === businessId && p.id === id));
  }

  insertPaymentRequest(request: PaymentRequest): void {
    this.current.paymentRequests.push(deepClone(request));
    this.recordChange("payment_request_insert", request);
  }

  updatePaymentRequest(request: PaymentRequest): void {
    const index = this.current.paymentRequests.findIndex((p) => p.businessId === request.businessId && p.id === request.id);
    if (index >= 0) this.current.paymentRequests[index] = deepClone(request);
    this.recordChange("payment_request_update", request);
  }

  listReceipts(businessId: string): Receipt[] {
    return deepClone(this.current.receipts.filter((r) => r.businessId === businessId));
  }

  getReceipt(businessId: string, id: string): Receipt | undefined {
    return deepClone(this.current.receipts.find((r) => r.businessId === businessId && r.id === id));
  }

  findReceiptByProviderPaymentId(
    businessId: string,
    providerAccountId: string,
    providerPaymentId: string,
  ): Receipt | undefined {
    return deepClone(this.current.receipts.find(
      (r) =>
        r.businessId === businessId &&
        r.providerAccountId === providerAccountId &&
        r.providerPaymentId === providerPaymentId,
    ));
  }

  insertReceipt(receipt: Receipt): void {
    this.current.receipts.push(deepClone(receipt));
    this.recordChange("receipt_insert", receipt);
  }

  updateReceipt(receipt: Receipt): void {
    const index = this.current.receipts.findIndex((r) => r.businessId === receipt.businessId && r.id === receipt.id);
    if (index >= 0) this.current.receipts[index] = deepClone(receipt);
    this.recordChange("receipt_update", receipt);
  }

  listAllocations(businessId: string): Allocation[] {
    return deepClone(this.current.allocations.filter((a) => a.businessId === businessId));
  }

  getAllocation(businessId: string, id: string): Allocation | undefined {
    return deepClone(this.current.allocations.find((a) => a.businessId === businessId && a.id === id));
  }

  insertAllocation(allocation: Allocation): void {
    this.current.allocations.push(deepClone(allocation));
    this.recordChange("allocation_insert", allocation);
  }

  updateAllocation(allocation: Allocation): void {
    const index = this.current.allocations.findIndex((a) => a.businessId === allocation.businessId && a.id === allocation.id);
    if (index >= 0) this.current.allocations[index] = deepClone(allocation);
    this.recordChange("allocation_update", allocation);
  }

  listRefunds(businessId: string): Refund[] {
    return deepClone(this.current.refunds.filter((r) => r.businessId === businessId));
  }

  insertRefund(refund: Refund): void {
    this.current.refunds.push(deepClone(refund));
    this.recordChange("refund_insert", refund);
  }

  listSettlements(businessId: string): Settlement[] {
    return deepClone(this.current.settlements.filter((s) => s.businessId === businessId));
  }

  findSettlementByReference(businessId: string, reference: string): Settlement | undefined {
    const needle = reference.trim().toLowerCase();
    return deepClone(this.current.settlements.find(
      (s) => s.businessId === businessId && s.reference?.trim().toLowerCase() === needle,
    ));
  }

  insertSettlement(settlement: Settlement): void {
    this.current.settlements.push(deepClone(settlement));
    this.recordChange("settlement_insert", settlement);
  }

  listPayoutProposals(businessId: string): PayoutProposal[] {
    return deepClone(this.current.payoutProposals.filter((p) => p.businessId === businessId));
  }

  insertPayoutProposal(proposal: PayoutProposal): void {
    this.current.payoutProposals.push(deepClone(proposal));
    this.recordChange("payout_proposal_insert", proposal);
  }

  listPayoutAttempts(businessId: string): PayoutAttempt[] {
    return deepClone(this.current.payoutAttempts.filter((a) => a.businessId === businessId));
  }

  insertPayoutAttempt(attempt: PayoutAttempt): void {
    this.current.payoutAttempts.push(deepClone(attempt));
    this.recordChange("payout_attempt_insert", attempt);
  }

  // ---- opening items ------------------------------------------------------
  listOpeningItems(businessId: string): OpeningItem[] {
    return deepClone(this.current.openingItems.filter((i) => i.businessId === businessId));
  }

  insertOpeningItem(item: OpeningItem): void {
    this.current.openingItems.push(deepClone(item));
    this.recordChange("opening_item_insert", item);
  }

  hasOpeningBalances(businessId: string): boolean {
    return this.current.openingPosted.has(businessId);
  }

  // Derived state: hydrated from the presence of an OPENING_BALANCE journal,
  // so no change log entry is emitted here.
  markOpeningBalancesPosted(businessId: string): void {
    this.current.openingPosted.add(businessId);
  }

  // ---- idempotency --------------------------------------------------------
  getRecord(businessId: string, operation: string, key: string): IdempotencyRecord | undefined {
    return deepClone(this.current.idempotency.find(
      (r) => r.businessId === businessId && r.operation === operation && r.key === key,
    ));
  }

  putRecord(record: IdempotencyRecord): void {
    const index = this.current.idempotency.findIndex(
      (r) => r.businessId === record.businessId && r.operation === record.operation && r.key === record.key,
    );
    if (index >= 0) this.current.idempotency[index] = deepClone(record);
    else this.current.idempotency.push(deepClone(record));
    this.recordChange("idempotency_put", record);
  }
}
