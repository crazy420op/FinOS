import type { PoolClient } from "pg";
import { Decimal, Money } from "@finos/domain";
import type {
  Account,
  AccountingPeriod,
  Allocation,
  AuditEvent,
  BankAccount,
  Batch,
  BatchCostingRecord,
  CostingRecord,
  CreditNote,
  DocumentSeries,
  DocumentTaxFact,
  GstSnapshot,
  IdempotencyRecord,
  Invoice,
  InvoiceLine,
  Item,
  Journal,
  JournalLine,
  LocationKind,
  MemoryState,
  OpeningItem,
  OutboxMessage,
  Party,
  Receipt,
  Refund,
  Settlement,
  StockLocation,
  StockMovement,
  StockReservation,
  StockTransfer,
  StockTransferLine,
  StoreChange,
  TaxCategory,
  TaxLine,
  TaxRuleVersion,
  UnitConversion,
} from "@finos/domain";
import { Db } from "./pool.js";

/** Thrown when the workspace version loaded by a command no longer matches the
 * database (another writer advanced it). The application maps this to HTTP 409. */
export class VersionConflictError extends Error {
  constructor(
    readonly businessId: string,
    readonly currentVersion: bigint,
    readonly expectedVersion: bigint,
  ) {
    super(`Workspace ${businessId} version conflict: expected ${expectedVersion}, found ${currentVersion}`);
    this.name = "VersionConflictError";
  }
}

// ---- scalar codecs ---------------------------------------------------------

/** The tenant profile columns the workspace read needs, from one snapshot. */
export interface BusinessProfileSnapshot {
  id: string;
  name: string;
  legalName: string;
  gstin?: string;
  stateCode?: string;
  address?: string;
  city?: string;
  state?: string;
  placeOfSupply?: string;
  upiId?: string;
  invoicePrefix?: string;
  financialYearStartMonth: number;
}

/** Version, profile and every hydrated row read from one repeatable snapshot. */
export interface WorkspaceSnapshot {
  version: bigint;
  /** Undefined when the business does not exist (or the caller has no row). */
  profile?: BusinessProfileSnapshot;
  state: MemoryState;
}

function toMoney(value: unknown): Money {
  return Money.fromPaise(BigInt(value as string | number | bigint));
}

function toDecimal(value: unknown, scale = 6): Decimal {
  return Decimal.fromString(String(value), scale);
}

/** Format a JS Date using local calendar components (pg parses `date` as local midnight). */
function formatLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Reconstruct a BusinessDate ("YYYY-MM-DD") from a pg `date` (parsed as local-midnight Date). */
function toIsoDate(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  // A raw date string is already calendar-shaped; never reinterpret it
  // through a timezone-aware Date.
  if (typeof value === "string") {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    if (match) return match[1]!;
  }
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return undefined;
  return formatLocalIsoDate(d);
}

/** Reconstruct an Instant (ISO-8601 UTC string) from a pg timestamptz. */
function toInstant(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  return (value instanceof Date ? value : new Date(String(value))).toISOString();
}

function toInstantRequired(value: unknown): string {
  return (value instanceof Date ? value : new Date(String(value))).toISOString();
}

function toUuidOrNull(value: string | undefined): string | null {
  return value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}

function encodeRecord(value: unknown): unknown {
  if (typeof value === "bigint") return { __finos: "bigint", value: value.toString() };
  if (value && typeof value === "object") {
    const candidate = value as { paise?: unknown; unscaled?: unknown; scale?: unknown };
    if (typeof candidate.paise === "bigint") return { __finos: "money", paise: candidate.paise.toString() };
    if (typeof candidate.unscaled === "bigint" && typeof candidate.scale === "number") return { __finos: "decimal", unscaled: candidate.unscaled.toString(), scale: candidate.scale };
    if (value instanceof Set) return { __finos: "set", values: [...value].map(encodeRecord) };
    if (Array.isArray(value)) return value.map(encodeRecord);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeRecord(item)]));
  }
  return value;
}

function decodeRecord(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeRecord);
  if (!value || typeof value !== "object") return value;
  const row = value as Record<string, unknown>;
  if (row.__finos === "bigint") return BigInt(row.value as string);
  if (row.__finos === "money") return Money.fromPaise(BigInt(row.paise as string));
  if (row.__finos === "decimal") return Decimal.of(BigInt(row.unscaled as string), Number(row.scale));
  if (row.__finos === "set") return new Set((row.values as unknown[]).map(decodeRecord));
  return Object.fromEntries(Object.entries(row).map(([key, item]) => [key, decodeRecord(item)]));
}

function recordKey(op: string, record: unknown): string {
  const row = record as { id?: unknown; key?: unknown; reference?: unknown };
  if (typeof row.id === "string") return row.id;
  if (typeof row.key === "string") return row.key;
  if (typeof row.reference === "string") return row.reference;
  return `${op}:${JSON.stringify(encodeRecord(record))}`;
}

function upsertById<T extends { id?: string }>(rows: T[], record: T): void {
  const index = record.id ? rows.findIndex((row) => row.id === record.id) : -1;
  if (index >= 0) rows[index] = record; else rows.push(record);
}

/** Insert snapshots must be applied before updates for the same record key. */
function domainRecordRank(op: string): number {
  if (op.endsWith("_insert")) return 0;
  if (op.endsWith("_update")) return 1;
  return 2;
}

function applyDomainRecord(state: MemoryState, op: string, record: unknown): void {
  switch (op) {
    case "beneficiary_insert": case "beneficiary_update": upsertById(state.beneficiaries, record as never); break;
    case "gst_snapshot_insert": case "gst_snapshot_update": upsertById(state.gstSnapshots, record as never); break;
    case "credit_note_insert": upsertById(state.creditNotes, record as never); break;
    case "purchase_order_insert": case "purchase_order_update": upsertById(state.purchaseOrders, record as never); break;
    case "bill_insert": upsertById(state.bills, record as never); break;
    case "supplier_adjustment_insert": upsertById(state.supplierAdjustments, record as never); break;
    case "bill_payment_insert": upsertById(state.billPayments, record as never); break;
    case "purchase_return_insert": upsertById(state.purchaseReturns, record as never); break;
    case "statement_import_insert": upsertById(state.statementImports, record as never); break;
    case "statement_row_insert": case "statement_row_update": upsertById(state.statementRows, record as never); break;
    case "payment_request_insert": case "payment_request_update": upsertById(state.paymentRequests, record as never); break;
    case "refund_insert": upsertById(state.refunds, record as never); break;
    case "settlement_insert": upsertById(state.settlements, record as never); break;
    case "payout_proposal_insert": upsertById(state.payoutProposals, record as never); break;
    case "payout_attempt_insert": upsertById(state.payoutAttempts, record as never); break;
    default: throw new Error(`Unsupported domain record op: ${op}`);
  }
}

function moneyInJson(value: unknown): Money {
  return Money.fromRupees(String(value));
}

function decimalInJson(value: unknown): Decimal {
  return Decimal.fromString(String(value), 6);
}

function taxLinesFromJson(value: unknown): TaxLine[] {
  const rows = Array.isArray(value) ? value : [];
  return rows.map((row: Record<string, unknown>) => ({
    component: row.component as TaxLine["component"],
    rate: decimalInJson(row.rate),
    amount: moneyInJson(row.amount),
  }));
}

// ---- mappers ---------------------------------------------------------------

function mapAccount(businessId: string, r: Record<string, unknown>): Account {
  return {
    businessId,
    code: r.code as string,
    name: r.name as string,
    type: r.type as Account["type"],
    control: (r.control_flag as Account["control"]) ?? null,
    normalSide: r.normal_side as Account["normalSide"],
    active: r.active as boolean,
    meta: (r.meta as Account["meta"]) ?? undefined,
  };
}

function mapPeriod(businessId: string, r: Record<string, unknown>): AccountingPeriod {
  return {
    businessId,
    periodKey: r.period_key as string,
    financialYear: r.financial_year as string,
    status: r.status as AccountingPeriod["status"],
    closedAt: toInstant(r.closed_at),
    closedBy: (r.closed_by as string | null) ?? undefined,
    closeReason: (r.close_reason as string | null) ?? undefined,
  };
}

function mapParty(businessId: string, r: Record<string, unknown>): Party {
  return {
    id: r.id as string,
    businessId,
    name: r.name as string,
    gstin: (r.gstin as string | null) ?? undefined,
    phone: (r.phone as string | null) ?? undefined,
    email: (r.email as string | null) ?? undefined,
    kind: r.kind as Party["kind"],
    addresses: [], // filled from party_addresses
    terms: (r.terms as string | null) ?? undefined,
    creditDays: Number(r.credit_days ?? 0),
    active: r.active as boolean,
    version: r.version as number,
    createdAt: toIsoDate(r.created_at) ?? "1970-01-01",
    updatedAt: toIsoDate(r.updated_at) ?? "1970-01-01",
  };
}

function mapItem(businessId: string, r: Record<string, unknown>): Item {
  return {
    id: r.id as string,
    businessId,
    sku: r.sku as string,
    name: r.name as string,
    hsn: r.hsn as string,
    baseUnit: r.base_unit as string,
    taxCategoryId: r.tax_category_id as string,
    reorderLevel: Number(r.reorder_level ?? 0),
    active: r.active as boolean,
    version: r.version as number,
  };
}

function mapTaxCategory(businessId: string, r: Record<string, unknown>): TaxCategory {
  return { id: r.id as string, businessId, name: r.name as string };
}

function mapUnitConversion(businessId: string, r: Record<string, unknown>): UnitConversion {
  return {
    businessId,
    itemId: r.item_id as string,
    fromUnit: r.from_unit as string,
    toUnit: r.to_unit as string,
    factor: toDecimal(r.factor),
  };
}

function mapTaxRule(businessId: string, r: Record<string, unknown>): TaxRuleVersion {
  const components = Array.isArray(r.components) ? r.components : [];
  return {
    id: r.id as string,
    businessId,
    taxCategoryId: r.tax_category_id as string,
    supplyType: r.supply_type as TaxRuleVersion["supplyType"],
    effectiveFrom: toIsoDate(r.effective_from) ?? "1970-01-01",
    effectiveTo: toIsoDate(r.effective_to),
    components: components.map((c: Record<string, unknown>) => ({
      code: c.code as TaxRuleVersion["components"][number]["code"],
      rate: decimalInJson(c.rate),
      inputEligible: (c.inputEligible as boolean | undefined) ?? undefined,
    })),
    sourceNote: (r.source_note as string | null) ?? undefined,
  };
}

function mapLocation(businessId: string, r: Record<string, unknown>): StockLocation {
  return {
    id: r.id as string,
    businessId,
    name: r.name as string,
    active: r.active as boolean,
    code: (r.code as string | null) ?? undefined,
    kind: (r.kind as LocationKind | null) ?? "WAREHOUSE",
    isDefault: (r.is_default as boolean | null) ?? false,
    address: (r.address as StockLocation["address"] | null) ?? undefined,
  };
}

function mapCosting(businessId: string, r: Record<string, unknown>): CostingRecord {
  return {
    businessId,
    itemId: r.item_id as string,
    locationId: r.location_id as string,
    quantity: toDecimal(r.quantity),
    totalValue: toMoney(r.value_paise),
    updatedAt: toIsoDate(r.updated_at) ?? "1970-01-01",
  };
}

function mapBatch(businessId: string, r: Record<string, unknown>): Batch {
  return {
    id: r.id as string,
    businessId,
    itemId: r.item_id as string,
    batchNumber: r.batch_number as string,
    manufacturingDate: toIsoDate(r.manufacturing_date),
    expiryDate: toIsoDate(r.expiry_date),
    status: r.status as Batch["status"],
    attributes: (r.attributes as Record<string, unknown> | null) ?? undefined,
    createdAt: (r.created_at as Date)?.toISOString?.() ?? (r.created_at as string | undefined),
    updatedAt: (r.updated_at as Date)?.toISOString?.() ?? (r.updated_at as string | undefined),
  };
}

function mapBatchCosting(businessId: string, r: Record<string, unknown>): BatchCostingRecord {
  return {
    businessId,
    itemId: r.item_id as string,
    locationId: r.location_id as string,
    batchId: r.batch_id as string,
    quantity: toDecimal(r.quantity),
    totalValue: toMoney(r.value_paise),
    updatedAt: toIsoDate(r.updated_at) ?? "1970-01-01",
  };
}

function mapStockReservation(businessId: string, r: Record<string, unknown>): StockReservation {
  return {
    id: r.id as string,
    businessId,
    itemId: r.item_id as string,
    locationId: r.location_id as string,
    batchId: (r.batch_id as string | null) ?? undefined,
    quantity: toDecimal(r.quantity),
    reservedForType: r.reserved_for_type as string,
    reservedForId: r.reserved_for_id as string,
    status: r.status as StockReservation["status"],
    notes: (r.notes as string | null) ?? undefined,
    createdAt: (r.created_at as Date)?.toISOString?.() ?? (r.created_at as string ?? ""),
    expiresAt: (r.expires_at as Date)?.toISOString?.() ?? (r.expires_at as string | undefined),
  };
}

function mapStockTransferLine(businessId: string, r: Record<string, unknown>): StockTransferLine {
  return {
    id: r.id as string,
    transferId: r.transfer_id as string,
    itemId: r.item_id as string,
    batchId: (r.batch_id as string | null) ?? undefined,
    quantity: toDecimal(r.quantity),
    receivedQuantity: toDecimal(r.received_quantity ?? 0),
    unitValue: r.unit_value_paise !== null && r.unit_value_paise !== undefined ? toMoney(r.unit_value_paise) : undefined,
    totalValue: r.total_value_paise !== null && r.total_value_paise !== undefined ? toMoney(r.total_value_paise) : undefined,
  };
}

function mapStockTransfer(businessId: string, r: Record<string, unknown>, lines: StockTransferLine[]): StockTransfer {
  return {
    id: r.id as string,
    businessId,
    transferNumber: r.transfer_number as string,
    sourceLocationId: r.source_location_id as string,
    targetLocationId: r.target_location_id as string,
    status: r.status as StockTransfer["status"],
    transferDate: toIsoDate(r.transfer_date) ?? "1970-01-01",
    shippedAt: (r.shipped_at as Date)?.toISOString?.() ?? (r.shipped_at as string | undefined),
    receivedAt: (r.received_at as Date)?.toISOString?.() ?? (r.received_at as string | undefined),
    notes: (r.notes as string | null) ?? undefined,
    lines,
    createdAt: (r.created_at as Date)?.toISOString?.() ?? (r.created_at as string ?? ""),
  };
}

function mapMovement(businessId: string, r: Record<string, unknown>): StockMovement {
  return {
    id: r.id as string,
    businessId,
    itemId: r.item_id as string,
    locationId: r.location_id as string,
    quantity: toDecimal(r.quantity),
    value: toMoney(r.value_paise),
    source: {
      kind: r.source_kind as StockMovement["source"]["kind"],
      id: r.source_id as string,
      action: r.source_action as string,
    },
    businessDate: toIsoDate(r.business_date) ?? "1970-01-01",
    reason: (r.reason as string | null) ?? undefined,
    batchId: (r.batch_id as string | null) ?? undefined,
    transferId: (r.transfer_id as string | null) ?? undefined,
  };
}

function mapInvoiceLine(businessId: string, invoiceId: string, r: Record<string, unknown>): InvoiceLine {
  return {
    id: r.id as string,
    itemId: (r.item_id as string | null) ?? undefined,
    taxCategoryId: (r.tax_category_id as string | null) ?? undefined,
    description: r.description as string,
    hsn: r.hsn as string,
    quantity: toDecimal(r.quantity),
    unit: r.unit as string,
    unitPrice: toDecimal(r.unit_price),
    discountRate: toDecimal(r.discount_rate),
    taxableValue: toMoney(r.taxable_paise),
    taxLines: taxLinesFromJson(r.tax_lines),
    taxAmount: toMoney(r.tax_paise),
    lineTotal: toMoney(r.total_paise),
    cogs: r.cogs_paise === null || r.cogs_paise === undefined ? undefined : toMoney(r.cogs_paise),
  };
}

function mapInvoice(businessId: string, r: Record<string, unknown>, lines: InvoiceLine[]): Invoice {
  const taxable = toMoney(r.taxable_paise);
  const tax = toMoney(r.tax_paise);
  const total = toMoney(r.total_paise);
  return {
    id: r.id as string,
    businessId,
    seriesId: (r.series_id as string | null) ?? "",
    number: r.number as string,
    status: r.status as Invoice["status"],
    version: r.version as number,
    buyerPartyId: r.buyer_party_id as string,
    buyerSnapshot: (r.buyer_snapshot as Invoice["buyerSnapshot"]) ?? undefined,
    placeOfSupply: r.place_of_supply as string,
    supplyType: r.supply_type as Invoice["supplyType"],
    invoiceDate: toIsoDate(r.invoice_date) ?? "1970-01-01",
    dueDate: toIsoDate(r.due_date),
    notes: (r.notes as string | null) ?? undefined,
    lines,
    totals: { taxable, tax, total },
    journalIds: Array.isArray(r.journal_ids) ? (r.journal_ids as string[]) : [],
    createdAt: toInstant(r.created_at) ?? "1970-01-01T00:00:00.000Z",
    postedAt: toInstant(r.posted_at),
    cancelledAt: toInstant(r.cancelled_at),
    cancellationReason: (r.cancellation_reason as string | null) ?? undefined,
  };
}

function mapReceipt(businessId: string, r: Record<string, unknown>): Receipt {
  return {
    id: r.id as string,
    businessId,
    method: r.method as Receipt["method"],
    amount: toMoney(r.amount_paise),
    status: r.status as Receipt["status"],
    businessDate: toIsoDate(r.business_date) ?? "1970-01-01",
    receivedAt: toInstantRequired(r.received_at),
    providerAccountId: (r.provider_account_id as string | null) ?? undefined,
    providerPaymentId: (r.provider_payment_id as string | null) ?? undefined,
    partyId: (r.party_id as string | null) ?? undefined,
    journalId: (r.journal_id as string | null) ?? undefined,
    reversedByReceiptId: (r.reversed_by_receipt_id as string | null) ?? undefined,
  };
}

function mapAllocation(businessId: string, r: Record<string, unknown>): Allocation {
  return {
    id: r.id as string,
    businessId,
    receiptId: r.receipt_id as string,
    amount: toMoney(r.amount_paise),
    targetType: r.target_type as Allocation["targetType"],
    targetId: (r.target_id as string | null) ?? undefined,
    partyId: (r.party_id as string | null) ?? undefined,
    businessDate: toIsoDate(r.business_date) ?? "1970-01-01",
    journalId: (r.journal_id as string | null) ?? undefined,
    reversedByAllocationId: (r.reversed_by_allocation_id as string | null) ?? undefined,
  };
}

function mapBankAccount(businessId: string, r: Record<string, unknown>): BankAccount {
  return {
    id: r.id as string,
    businessId,
    name: r.name as string,
    ledgerAccountCode: (r.ledger_account_code as string | null) ?? "",
    accountNumberMasked: r.account_number_masked as string,
    ifsc: r.ifsc as string,
    active: r.active as boolean,
  };
}

function mapAudit(businessId: string, r: Record<string, unknown>): AuditEvent {
  return {
    id: r.id as string,
    businessId,
    actorId: (r.actor_id as string | null) ?? undefined,
    action: r.action as string,
    targetType: r.target_type as string,
    targetId: r.target_id as string,
    reason: (r.reason as string | null) ?? undefined,
    before: r.before ?? undefined,
    after: r.after ?? undefined,
    at: toInstantRequired(r.at),
    correlationId: (r.correlation_id as string | null) ?? undefined,
  };
}

function mapOutbox(businessId: string, r: Record<string, unknown>): OutboxMessage {
  return {
    id: r.id as string,
    businessId,
    aggregateType: r.aggregate_type as string,
    aggregateId: r.aggregate_id as string,
    eventType: r.event_type as string,
    payload: r.payload,
    createdAt: toInstantRequired(r.created_at),
    sequence: r.sequence === null || r.sequence === undefined ? undefined : BigInt(r.sequence as string | number),
  };
}

function mapIdempotency(businessId: string, r: Record<string, unknown>): IdempotencyRecord {
  return {
    businessId,
    operation: r.operation as string,
    key: r.key as string,
    requestHash: r.request_hash as string,
    response: r.response,
    createdAt: toInstantRequired(r.created_at),
    expiresAt: toInstantRequired(r.expires_at),
  };
}

function mapOpeningItem(businessId: string, r: Record<string, unknown>): OpeningItem {
  return {
    id: r.id as string,
    businessId,
    type: r.type as OpeningItem["type"],
    partyId: r.party_id as string,
    reference: r.reference as string,
    amount: toMoney(r.amount_paise),
    dueDate: toIsoDate(r.due_date) ?? "1970-01-01",
  };
}

function mapBusinessProfile(r: Record<string, unknown>): BusinessProfileSnapshot {
  return {
    id: r.id as string,
    name: (r.name as string | null) ?? (r.legal_name as string),
    legalName: r.legal_name as string,
    gstin: (r.gstin as string | null) ?? undefined,
    stateCode: (r.state_code as string | null) ?? undefined,
    address: (r.address as string | null) ?? undefined,
    city: (r.city as string | null) ?? undefined,
    state: (r.state as string | null) ?? undefined,
    placeOfSupply: (r.place_of_supply as string | null) ?? undefined,
    upiId: (r.upi_id as string | null) ?? undefined,
    invoicePrefix: (r.invoice_prefix as string | null) ?? undefined,
    financialYearStartMonth: Number(r.financial_year_start_month ?? 4),
  };
}

function mapTaxFact(businessId: string, r: Record<string, unknown>): DocumentTaxFact {
  return {
    businessId,
    id: r.id as string,
    documentType: r.document_type as DocumentTaxFact["documentType"],
    documentId: r.document_id as string,
    documentDate: toIsoDate(r.document_date) ?? "1970-01-01",
    ruleId: (r.rule_id as string | null) ?? undefined,
    supplyType: r.supply_type as DocumentTaxFact["supplyType"],
    placeOfSupplyState: r.place_of_supply as string,
    partyId: (r.party_id as string | null) ?? undefined,
    partyGstin: (r.party_gstin as string | null) ?? undefined,
    hsn: r.hsn as string,
    taxableValue: toMoney(r.taxable_paise),
    taxLines: taxLinesFromJson(r.tax_lines ?? []),
  };
}

function mapSeries(businessId: string, r: Record<string, unknown>): DocumentSeries {
  return {
    id: r.id as string,
    businessId,
    documentType: r.document_type as DocumentSeries["documentType"],
    prefix: r.prefix as string,
    nextNumber: Number(r.next_number as string | number),
    financialYear: r.financial_year as string,
  };
}

/**
 * PostgreSQL workspace repository: hydrates a `MemoryStore` working set from
 * the normalized schema and flushes the domain change log back (write-through).
 * Unmapped ops throw — a write is never silently lost on restart.
 */
export class WorkspaceRepo {
  constructor(private readonly db: Db) {}

  // ---- hydrate -------------------------------------------------------------
  async hydrate(businessId: string): Promise<MemoryState> {
    return this.db.withBusiness(businessId, (client) => this.hydrateState(client, businessId));
  }

  /**
   * Read the business version, tenant profile and every hydrated row from one
   * REPEATABLE READ read-only snapshot. A concurrent commit between any two
   * queries is invisible to this snapshot, so the returned version, profile and
   * working set always describe the same committed state.
   */
  async loadSnapshot(businessId: string): Promise<WorkspaceSnapshot> {
    return this.db.withReadSnapshot(businessId, async (client) => {
      const versionRow = (await client.query(
        `SELECT version FROM finos.business_state WHERE business_id = $1`,
        [businessId],
      )).rows[0];
      const version = versionRow ? BigInt(versionRow.version as string | number) : 0n;

      // The runtime role cannot SELECT finos.businesses directly (migration
      // 012); this narrow security-definer function reads only the current
      // tenant's profile using the same transaction-local GUC.
      const profileRow = (await client.query(
        `SELECT id, name, legal_name, gstin, state_code, address, city, state, place_of_supply, upi_id, invoice_prefix, financial_year_start_month
         FROM finos.current_business_profile()`,
      )).rows[0];

      const state = await this.hydrateState(client, businessId);
      return {
        version,
        profile: profileRow ? mapBusinessProfile(profileRow) : undefined,
        state,
      };
    });
  }

  private async hydrateState(client: PoolClient, businessId: string): Promise<MemoryState> {
    const state: MemoryState = {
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
      batches: [],
      batchCostings: [],
      stockReservations: [],
      stockTransfers: [],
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

    state.accounts = (await client.query(
      `SELECT code, name, type, control_flag, normal_side, active, meta FROM finos.accounts WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapAccount(businessId, r));

    state.periods = (await client.query(
      `SELECT period_key, financial_year, status, closed_at, closed_by, close_reason FROM finos.accounting_periods WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapPeriod(businessId, r));

    state.series = (await client.query(
      `SELECT id, document_type, prefix, next_number, financial_year FROM finos.document_series WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapSeries(businessId, r));

    const journals = (await client.query(
      `SELECT id, source_kind, source_id, source_action, effective_date, period_key, reversal_of, description, created_at, created_by
       FROM finos.journals WHERE business_id = $1 ORDER BY created_at`,
      [businessId],
    )).rows;
    const journalLines = (await client.query(
      `SELECT journal_id, seq, account, debit_paise, credit_paise, party_id, description
       FROM finos.journal_lines WHERE business_id = $1 ORDER BY journal_id, seq`,
      [businessId],
    )).rows;
    const linesByJournal = new Map<string, JournalLine[]>();
    for (const lr of journalLines) {
      const arr = linesByJournal.get(lr.journal_id) ?? [];
      arr.push({
        account: lr.account,
        debit: toMoney(lr.debit_paise),
        credit: toMoney(lr.credit_paise),
        partyId: lr.party_id ?? undefined,
        description: lr.description ?? undefined,
      });
      linesByJournal.set(lr.journal_id, arr);
    }
    state.journals = journals.map((r) => ({
      id: r.id,
      businessId,
      source: { kind: r.source_kind, id: r.source_id, action: r.source_action },
      effectiveDate: toIsoDate(r.effective_date) ?? "1970-01-01",
      periodKey: r.period_key,
      reversalOf: r.reversal_of ?? undefined,
      description: r.description,
      lines: linesByJournal.get(r.id) ?? [],
      createdAt: toInstantRequired(r.created_at),
      createdBy: r.created_by ?? undefined,
    }));
    // Derived flags (mirror MemoryStore.clone()): a business whose history
    // contains an OPENING_BALANCE journal must never re-post opening
    // balances after a restart.
    for (const j of state.journals) {
      if (j.source.kind === "OPENING_BALANCE") state.openingPosted.add(j.businessId);
    }

    state.parties = (await client.query(
      `SELECT id, name, gstin, phone, email, kind, terms, credit_days, active, version, created_at, updated_at FROM finos.parties WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapParty(businessId, r));
    const addresses = (await client.query(
      `SELECT party_id, line1, line2, city, state_code, pincode FROM finos.party_addresses WHERE business_id = $1`,
      [businessId],
    )).rows;
    for (const ar of addresses) {
      const party = state.parties.find((p) => p.id === ar.party_id);
      party?.addresses.push({
        line1: ar.line1,
        line2: ar.line2 ?? undefined,
        city: ar.city,
        stateCode: ar.state_code,
        pincode: ar.pincode,
      });
    }

    state.items = (await client.query(
      `SELECT id, sku, name, hsn, base_unit, tax_category_id, reorder_level, active, version FROM finos.items WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapItem(businessId, r));

    state.taxCategories = (await client.query(
      `SELECT id, name FROM finos.tax_categories WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapTaxCategory(businessId, r));

    state.unitConversions = (await client.query(
      `SELECT item_id, from_unit, to_unit, factor FROM finos.unit_conversions WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapUnitConversion(businessId, r));

    state.taxRules = (await client.query(
      `SELECT id, tax_category_id, supply_type, effective_from, effective_to, components, source_note FROM finos.tax_rule_versions WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapTaxRule(businessId, r));

    state.locations = (await client.query(
      `SELECT id, name, active, code, kind, is_default, address FROM finos.locations WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapLocation(businessId, r));

    state.costing = (await client.query(
      `SELECT item_id, location_id, quantity, value_paise, updated_at FROM finos.costing_records WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapCosting(businessId, r));

    state.batches = (await client.query(
      `SELECT id, item_id, batch_number, manufacturing_date, expiry_date, status, attributes, created_at, updated_at
       FROM finos.batches WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapBatch(businessId, r));

    state.batchCostings = (await client.query(
      `SELECT item_id, location_id, batch_id, quantity, value_paise, updated_at
       FROM finos.batch_costings WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapBatchCosting(businessId, r));

    state.stockReservations = (await client.query(
      `SELECT id, item_id, location_id, batch_id, quantity, reserved_for_type, reserved_for_id, status, notes, created_at, expires_at
       FROM finos.stock_reservations WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapStockReservation(businessId, r));

    const transferRows = (await client.query(
      `SELECT id, transfer_number, source_location_id, target_location_id, status, transfer_date, shipped_at, received_at, notes, created_at
       FROM finos.stock_transfers WHERE business_id = $1`,
      [businessId],
    )).rows;

    const transferLineRows = (await client.query(
      `SELECT id, transfer_id, item_id, batch_id, quantity, received_quantity, unit_value_paise, total_value_paise
       FROM finos.stock_transfer_lines WHERE business_id = $1 ORDER BY id`,
      [businessId],
    )).rows;

    const linesByTransfer = new Map<string, StockTransferLine[]>();
    for (const lr of transferLineRows) {
      const arr = linesByTransfer.get(lr.transfer_id as string) ?? [];
      arr.push(mapStockTransferLine(businessId, lr));
      linesByTransfer.set(lr.transfer_id as string, arr);
    }
    state.stockTransfers = transferRows.map((r) => mapStockTransfer(businessId, r, linesByTransfer.get(r.id as string) ?? []));

    state.movements = (await client.query(
      `SELECT id, item_id, location_id, quantity, value_paise, source_kind, source_id, source_action, business_date, reason, batch_id, transfer_id
       FROM finos.stock_movements WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapMovement(businessId, r));

    const invoices = (await client.query(
      `SELECT id, series_id, number, status, version, buyer_party_id, buyer_snapshot, place_of_supply, supply_type,
              invoice_date, due_date, notes, taxable_paise, tax_paise, total_paise, posted_at, cancelled_at, cancellation_reason, created_at, journal_ids
       FROM finos.invoices WHERE business_id = $1`,
      [businessId],
    )).rows;
    const invoiceLines = (await client.query(
      `SELECT invoice_id, id, item_id, tax_category_id, description, hsn, quantity, unit, unit_price, discount_rate,
              taxable_paise, tax_paise, total_paise, cogs_paise, tax_lines
       FROM finos.invoice_lines WHERE business_id = $1 ORDER BY invoice_id, line_order, id`,
      [businessId],
    )).rows;
    const linesByInvoice = new Map<string, InvoiceLine[]>();
    for (const lr of invoiceLines) {
      const arr = linesByInvoice.get(lr.invoice_id) ?? [];
      arr.push(mapInvoiceLine(businessId, lr.invoice_id, lr));
      linesByInvoice.set(lr.invoice_id, arr);
    }
    state.invoices = invoices.map((r) => mapInvoice(businessId, r, linesByInvoice.get(r.id) ?? []));

    state.receipts = (await client.query(
      `SELECT id, method, amount_paise, status, business_date, received_at, provider_account_id, provider_payment_id, party_id, journal_id, reversed_by_receipt_id
       FROM finos.receipts WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapReceipt(businessId, r));

    state.allocations = (await client.query(
      `SELECT id, receipt_id, amount_paise, target_type, target_id, party_id, business_date, journal_id, reversed_by_allocation_id
       FROM finos.allocations WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapAllocation(businessId, r));

    state.bankAccounts = (await client.query(
      `SELECT id, name, ledger_account_code, account_number_masked, ifsc, active FROM finos.bank_accounts WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapBankAccount(businessId, r));

    state.audit = (await client.query(
      `SELECT id, actor_id, action, target_type, target_id, reason, before, after, at, correlation_id FROM finos.audit_events WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapAudit(businessId, r));

    state.outbox = (await client.query(
      `SELECT id, aggregate_type, aggregate_id, event_type, payload, sequence, created_at FROM finos.outbox WHERE business_id = $1 ORDER BY sequence`,
      [businessId],
    )).rows.map((r) => mapOutbox(businessId, r));
    // Rebuild the per-business outbox sequence counter so the next insert
    // continues after the highest stored sequence (UNIQUE (business_id,
    // sequence) in Postgres) instead of restarting at 1.
    const maxSequence = state.outbox.reduce(
      (max, m) => (m.sequence !== undefined && m.sequence > max ? m.sequence : max),
      0n,
    );
    if (maxSequence > 0n) state.outboxSequence[businessId] = maxSequence;

    state.idempotency = (await client.query(
      `SELECT operation, key, request_hash, response, created_at, expires_at FROM finos.idempotency_records WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapIdempotency(businessId, r));

    state.openingItems = (await client.query(
      `SELECT id, type, party_id, reference, amount_paise, due_date FROM finos.opening_items WHERE business_id = $1`,
      [businessId],
    )).rows.map((r) => mapOpeningItem(businessId, r));

    state.taxFacts = await this.hydrateTaxFacts(client, businessId);

    const genericRows = (await client.query(
      `SELECT op, payload FROM finos.domain_records WHERE business_id = $1
       ORDER BY CASE WHEN op LIKE '%_insert' THEN 0 WHEN op LIKE '%_update' THEN 1 ELSE 2 END,
                updated_at, op, record_key`,
      [businessId],
    )).rows as Array<{ op: string; payload: unknown }>;
    // Stable ordering also when a driver returns rows in an arbitrary order:
    // an insert must never replay over a newer update.
    genericRows.sort((a, b) => domainRecordRank(a.op) - domainRecordRank(b.op));
    for (const row of genericRows) applyDomainRecord(state, row.op, decodeRecord(row.payload));

    return state;
  }

  private async hydrateTaxFacts(client: PoolClient, businessId: string): Promise<DocumentTaxFact[]> {
    // Authoritative source facts, one append-only row per identity.
    const factRows = (await client.query(
      `SELECT id, document_type, document_id, document_date, rule_id, supply_type, place_of_supply, party_id, party_gstin, hsn, taxable_paise, tax_lines
       FROM finos.document_tax_facts WHERE business_id = $1
       ORDER BY document_date, document_type, document_id, id`,
      [businessId],
    )).rows;
    const facts = factRows.map((r) => mapTaxFact(businessId, r));

    // Legacy rows merged source lines by document + HSN and kept only the first
    // rate. Keep them for documents that have no source-fact rows so their
    // amounts still reach register totals, but flag them unresolved: their
    // per-rate base cannot be proven and must not be bucketed by guesswork.
    const coveredDocuments = new Set(
      facts.map((fact) => `${fact.documentType}:${fact.documentId}`),
    );
    const legacyRows = (await client.query(
      `SELECT document_type, document_id, document_date, rule_id, supply_type, place_of_supply, party_id, party_gstin, hsn, taxable_paise, component, rate, amount_paise
       FROM finos.document_tax_lines WHERE business_id = $1`,
      [businessId],
    )).rows;
    const legacy = new Map<string, DocumentTaxFact>();
    for (const r of legacyRows) {
      const documentKey = `${r.document_type}:${r.document_id}`;
      if (coveredDocuments.has(documentKey)) continue;
      const key = `${documentKey}:${r.hsn}`;
      let fact = legacy.get(key);
      if (!fact) {
        fact = {
          businessId,
          documentType: r.document_type,
          documentId: r.document_id,
          documentDate: toIsoDate(r.document_date) ?? "1970-01-01",
          ruleId: r.rule_id,
          supplyType: r.supply_type,
          placeOfSupplyState: r.place_of_supply,
          partyId: r.party_id ?? undefined,
          partyGstin: r.party_gstin ?? undefined,
          hsn: r.hsn,
          taxableValue: toMoney(r.taxable_paise),
          taxLines: [],
          unresolvedReason: "LEGACY_DOCUMENT_TAX_LINES",
        };
        legacy.set(key, fact);
      }
      fact.taxLines.push({
        component: r.component as TaxLine["component"],
        rate: toDecimal(r.rate),
        amount: toMoney(r.amount_paise),
      });
    }
    return [...facts, ...legacy.values()];
  }

  // ---- version -------------------------------------------------------------
  /** Current optimistic-concurrency version (0 when the business is unknown). */
  async getVersion(businessId: string): Promise<bigint> {
    return this.db.withBusiness(businessId, async (client) => {
      const res = await client.query(
        `SELECT version FROM finos.business_state WHERE business_id = $1`,
        [businessId],
      );
      return res.rows[0] ? BigInt(res.rows[0].version as string | number) : 0n;
    });
  }

  // ---- persist -------------------------------------------------------------
  /** Persist a command's changes atomically, guarded by the business version. */
  async persist(businessId: string, expectedVersion: bigint, changes: StoreChange[]): Promise<bigint> {
    return this.db.withBusiness(businessId, async (client) => {
      // FOR UPDATE cannot lock an absent row. Ensure first writers contend on
      // the unique business key before checking their expected version.
      await client.query(
        `INSERT INTO finos.business_state (business_id, version, updated_at) VALUES ($1, 0, now())
         ON CONFLICT (business_id) DO NOTHING`,
        [businessId],
      );
      const vres = await client.query(
        `SELECT version FROM finos.business_state WHERE business_id = $1 FOR UPDATE`,
        [businessId],
      );
      const current = vres.rows[0] ? BigInt(vres.rows[0].version as string | number) : 0n;
      if (current !== expectedVersion) {
        throw new VersionConflictError(businessId, current, expectedVersion);
      }
      await this.flush(client, changes);
      const next = current + 1n;
      await client.query(
        `INSERT INTO finos.business_state (business_id, version, updated_at) VALUES ($1, $2, now())
         ON CONFLICT (business_id) DO UPDATE SET version = EXCLUDED.version, updated_at = now()`,
        [businessId, next.toString()],
      );
      return next;
    });
  }

  async flush(client: PoolClient, changes: StoreChange[]): Promise<void> {
    for (const change of changes) {
      switch (change.op) {
        case "accounts_seed":
          for (const account of change.record as Account[]) await this.insertAccount(client, account);
          break;
        case "period_upsert":
          await this.upsertPeriod(client, change.record as AccountingPeriod);
          break;
        case "series_upsert":
          await this.upsertSeries(client, change.record as DocumentSeries);
          break;
        case "journal_insert":
          await this.insertJournal(client, change.record as Journal);
          break;
        case "party_insert":
          await this.upsertParty(client, change.record as Party);
          break;
        case "party_update":
          await this.upsertParty(client, change.record as Party);
          break;
        case "item_insert":
          await this.upsertItem(client, change.record as Item);
          break;
        case "item_update":
          await this.upsertItem(client, change.record as Item);
          break;
        case "tax_category_insert":
          await this.insertTaxCategory(client, change.record as TaxCategory);
          break;
        case "unit_conversion_insert":
          await this.insertUnitConversion(client, change.record as UnitConversion);
          break;
        case "tax_rule_insert":
          await this.insertTaxRule(client, change.record as TaxRuleVersion);
          break;
        case "tax_fact_insert":
          await this.insertTaxFact(client, change.record as DocumentTaxFact);
          break;
        case "location_insert":
          await this.insertLocation(client, change.record as StockLocation);
          break;
        case "location_update":
          await this.updateLocation(client, change.record as StockLocation);
          break;
        case "costing_upsert":
          await this.upsertCosting(client, change.record as CostingRecord);
          break;
        case "batch_insert":
          await this.insertBatch(client, change.record as Batch);
          break;
        case "batch_update":
          await this.updateBatch(client, change.record as Batch);
          break;
        case "batch_costing_upsert":
          await this.upsertBatchCosting(client, change.record as BatchCostingRecord);
          break;
        case "stock_reservation_insert":
          await this.insertStockReservation(client, change.record as StockReservation);
          break;
        case "stock_reservation_update":
          await this.updateStockReservation(client, change.record as StockReservation);
          break;
        case "stock_transfer_insert":
          await this.insertStockTransfer(client, change.record as StockTransfer);
          break;
        case "stock_transfer_update":
          await this.updateStockTransfer(client, change.record as StockTransfer);
          break;
        case "movement_insert":
          await this.insertMovement(client, change.record as StockMovement);
          break;
        case "invoice_insert":
          await this.upsertInvoice(client, change.record as Invoice);
          break;
        case "invoice_update":
          await this.upsertInvoice(client, change.record as Invoice);
          break;
        case "receipt_insert":
          await this.upsertReceipt(client, change.record as Receipt);
          break;
        case "receipt_update":
          await this.upsertReceipt(client, change.record as Receipt);
          break;
        case "allocation_insert":
          await this.upsertAllocation(client, change.record as Allocation);
          break;
        case "allocation_update":
          await this.upsertAllocation(client, change.record as Allocation);
          break;
        case "bank_account_insert":
          await this.upsertBankAccount(client, change.record as BankAccount);
          break;
        case "bank_account_update":
          await this.upsertBankAccount(client, change.record as BankAccount);
          break;
        case "audit_insert":
          await this.insertAudit(client, change.record as AuditEvent);
          break;
        case "outbox_insert":
          await this.insertOutbox(client, change.record as OutboxMessage);
          break;
        case "idempotency_put":
          await this.putIdempotency(client, change.record as IdempotencyRecord);
          break;
        case "opening_item_insert":
          await this.insertOpeningItem(client, change.record as OpeningItem);
          break;
        default:
          await this.insertDomainRecord(client, change.op, change.record);
      }
    }
  }

  private async insertDomainRecord(client: PoolClient, op: string, record: unknown): Promise<void> {
    const row = record as { businessId?: string };
    if (!row.businessId) throw new Error(`Domain record ${op} has no businessId`);
    await client.query(
      `INSERT INTO finos.domain_records (business_id, op, record_key, payload)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (business_id, op, record_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
      [row.businessId, op, recordKey(op, record), JSON.stringify(encodeRecord(record))],
    );
  }

  // ---- write mappers -------------------------------------------------------

  private async insertAccount(client: PoolClient, a: Account): Promise<void> {
    await client.query(
      `INSERT INTO finos.accounts (business_id, code, name, type, control_flag, normal_side, active, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (business_id, code) DO NOTHING`,
      [a.businessId, a.code, a.name, a.type, a.control ?? null, a.normalSide, a.active, a.meta ? JSON.stringify(a.meta) : null],
    );
  }

  private async upsertPeriod(client: PoolClient, p: AccountingPeriod): Promise<void> {
    await client.query(
      `INSERT INTO finos.accounting_periods (business_id, period_key, financial_year, status, closed_at, closed_by, close_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (business_id, period_key) DO UPDATE SET status = EXCLUDED.status, closed_at = EXCLUDED.closed_at, closed_by = EXCLUDED.closed_by, close_reason = EXCLUDED.close_reason`,
      [p.businessId, p.periodKey, p.financialYear, p.status, p.closedAt ?? null, p.closedBy ?? null, p.closeReason ?? null],
    );
  }

  private async upsertSeries(client: PoolClient, s: DocumentSeries): Promise<void> {
    await client.query(
      `INSERT INTO finos.document_series (id, business_id, document_type, prefix, next_number, financial_year)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET prefix = EXCLUDED.prefix, next_number = EXCLUDED.next_number, financial_year = EXCLUDED.financial_year`,
      [s.id, s.businessId, s.documentType, s.prefix, s.nextNumber, s.financialYear],
    );
  }

  private async insertJournal(client: PoolClient, j: Journal): Promise<void> {
    await client.query(
      `INSERT INTO finos.journals (id, business_id, source_kind, source_id, source_action, effective_date, period_key, reversal_of, description, created_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [j.id, j.businessId, j.source.kind, j.source.id, j.source.action, j.effectiveDate, j.periodKey, j.reversalOf ?? null, j.description, j.createdAt, toUuidOrNull(j.createdBy)],
    );
    for (let i = 0; i < j.lines.length; i++) {
      const line = j.lines[i]!;
      await client.query(
        `INSERT INTO finos.journal_lines (business_id, journal_id, seq, account, debit_paise, credit_paise, party_id, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [j.businessId, j.id, i, line.account, line.debit.paise, line.credit.paise, line.partyId ?? null, line.description ?? null],
      );
    }
  }

  private async upsertParty(client: PoolClient, p: Party): Promise<void> {
    await client.query(
      `INSERT INTO finos.parties (id, business_id, name, gstin, phone, email, kind, terms, credit_days, active, version, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (business_id, id) DO UPDATE SET name = EXCLUDED.name, gstin = EXCLUDED.gstin, phone = EXCLUDED.phone, email = EXCLUDED.email, kind = EXCLUDED.kind, terms = EXCLUDED.terms, credit_days = EXCLUDED.credit_days, active = EXCLUDED.active, version = EXCLUDED.version, updated_at = EXCLUDED.updated_at`,
      [p.id, p.businessId, p.name, p.gstin ?? null, p.phone ?? null, p.email ?? null, p.kind, p.terms ?? null, p.creditDays, p.active, p.version, p.createdAt, p.updatedAt],
    );
    await client.query(`DELETE FROM finos.party_addresses WHERE business_id = $1 AND party_id = $2`, [p.businessId, p.id]);
    for (const addr of p.addresses) {
      await client.query(
        `INSERT INTO finos.party_addresses (business_id, party_id, line1, line2, city, state_code, pincode)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [p.businessId, p.id, addr.line1, addr.line2 ?? null, addr.city, addr.stateCode, addr.pincode],
      );
    }
  }

  private async upsertItem(client: PoolClient, i: Item): Promise<void> {
    await client.query(
      `INSERT INTO finos.items (id, business_id, sku, name, hsn, base_unit, tax_category_id, reorder_level, active, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (business_id, id) DO UPDATE SET sku = EXCLUDED.sku, name = EXCLUDED.name, hsn = EXCLUDED.hsn, base_unit = EXCLUDED.base_unit, tax_category_id = EXCLUDED.tax_category_id, reorder_level = EXCLUDED.reorder_level, active = EXCLUDED.active, version = EXCLUDED.version`,
      [i.id, i.businessId, i.sku, i.name, i.hsn, i.baseUnit, i.taxCategoryId, i.reorderLevel, i.active, i.version],
    );
  }

  private async insertTaxCategory(client: PoolClient, c: TaxCategory): Promise<void> {
    await client.query(
      `INSERT INTO finos.tax_categories (id, business_id, name) VALUES ($1,$2,$3) ON CONFLICT (business_id, id) DO NOTHING`,
      [c.id, c.businessId, c.name],
    );
  }

  private async insertUnitConversion(client: PoolClient, u: UnitConversion): Promise<void> {
    await client.query(
      `INSERT INTO finos.unit_conversions (business_id, item_id, from_unit, to_unit, factor)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (business_id, item_id, from_unit, to_unit) DO NOTHING`,
      [u.businessId, u.itemId, u.fromUnit, u.toUnit, u.factor.toString()],
    );
  }

  private async insertTaxRule(client: PoolClient, r: TaxRuleVersion): Promise<void> {
    await client.query(
      `INSERT INTO finos.tax_rule_versions (id, business_id, tax_category_id, supply_type, effective_from, effective_to, components, source_note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (business_id, id) DO NOTHING`,
      [r.id, r.businessId, r.taxCategoryId, r.supplyType, r.effectiveFrom, r.effectiveTo ?? null, JSON.stringify(r.components), r.sourceNote ?? null],
    );
  }

  private async insertTaxFact(client: PoolClient, f: DocumentTaxFact): Promise<void> {
    if (f.id === undefined) {
      // Identity is assigned by the store before the change log; a missing id
      // would make source attribution non-reproducible after hydration.
      throw new Error(
        `Tax fact ${f.documentType}/${f.documentId}/${f.hsn} is missing its source-fact identity`,
      );
    }
    await client.query(
      // Append-only: one row per source fact. Replaying the same change (for
      // example after a retry) is idempotent on the stable identity.
      `INSERT INTO finos.document_tax_facts (business_id, id, document_type, document_id, document_date, rule_id, supply_type, place_of_supply, party_id, party_gstin, hsn, taxable_paise, tax_lines)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (business_id, id) DO NOTHING`,
      [
        f.businessId,
        f.id,
        f.documentType,
        f.documentId,
        f.documentDate,
        f.ruleId,
        f.supplyType,
        f.placeOfSupplyState,
        f.partyId ?? null,
        f.partyGstin ?? null,
        f.hsn,
        f.taxableValue.paise,
        JSON.stringify(f.taxLines),
      ],
    );
  }

  private async insertLocation(client: PoolClient, l: StockLocation): Promise<void> {
    await client.query(
      `INSERT INTO finos.locations (id, business_id, name, active, code, kind, is_default, address)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (business_id, id) DO UPDATE SET
         name = EXCLUDED.name,
         active = EXCLUDED.active,
         code = EXCLUDED.code,
         kind = EXCLUDED.kind,
         is_default = EXCLUDED.is_default,
         address = EXCLUDED.address`,
      [
        l.id,
        l.businessId,
        l.name,
        l.active,
        l.code ?? null,
        l.kind ?? "WAREHOUSE",
        l.isDefault ?? false,
        l.address ? JSON.stringify(l.address) : null,
      ],
    );
  }

  private async updateLocation(client: PoolClient, l: StockLocation): Promise<void> {
    await client.query(
      `UPDATE finos.locations
       SET name = $3, active = $4, code = $5, kind = $6, is_default = $7, address = $8
       WHERE business_id = $1 AND id = $2`,
      [
        l.businessId,
        l.id,
        l.name,
        l.active,
        l.code ?? null,
        l.kind ?? "WAREHOUSE",
        l.isDefault ?? false,
        l.address ? JSON.stringify(l.address) : null,
      ],
    );
  }

  private async upsertCosting(client: PoolClient, c: CostingRecord): Promise<void> {
    await client.query(
      `INSERT INTO finos.costing_records (business_id, item_id, location_id, quantity, value_paise, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (business_id, item_id, location_id) DO UPDATE SET quantity = EXCLUDED.quantity, value_paise = EXCLUDED.value_paise, updated_at = EXCLUDED.updated_at`,
      [c.businessId, c.itemId, c.locationId, c.quantity.toString(), c.totalValue.paise, c.updatedAt],
    );
  }

  private async insertBatch(client: PoolClient, b: Batch): Promise<void> {
    await client.query(
      `INSERT INTO finos.batches (id, business_id, item_id, batch_number, manufacturing_date, expiry_date, status, attributes, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (business_id, item_id, batch_number) DO UPDATE SET
         manufacturing_date = EXCLUDED.manufacturing_date,
         expiry_date = EXCLUDED.expiry_date,
         status = EXCLUDED.status,
         attributes = EXCLUDED.attributes,
         updated_at = EXCLUDED.updated_at`,
      [
        b.id,
        b.businessId,
        b.itemId,
        b.batchNumber,
        b.manufacturingDate ?? null,
        b.expiryDate ?? null,
        b.status,
        b.attributes ? JSON.stringify(b.attributes) : null,
        b.createdAt ?? new Date().toISOString(),
        b.updatedAt ?? new Date().toISOString(),
      ],
    );
  }

  private async updateBatch(client: PoolClient, b: Batch): Promise<void> {
    await client.query(
      `UPDATE finos.batches
       SET manufacturing_date = $3, expiry_date = $4, status = $5, attributes = $6, updated_at = $7
       WHERE business_id = $1 AND id = $2`,
      [
        b.businessId,
        b.id,
        b.manufacturingDate ?? null,
        b.expiryDate ?? null,
        b.status,
        b.attributes ? JSON.stringify(b.attributes) : null,
        b.updatedAt ?? new Date().toISOString(),
      ],
    );
  }

  private async upsertBatchCosting(client: PoolClient, c: BatchCostingRecord): Promise<void> {
    await client.query(
      `INSERT INTO finos.batch_costings (business_id, item_id, location_id, batch_id, quantity, value_paise, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (business_id, item_id, location_id, batch_id) DO UPDATE SET
         quantity = EXCLUDED.quantity,
         value_paise = EXCLUDED.value_paise,
         updated_at = EXCLUDED.updated_at`,
      [c.businessId, c.itemId, c.locationId, c.batchId, c.quantity.toString(), c.totalValue.paise, c.updatedAt],
    );
  }

  private async insertStockReservation(client: PoolClient, r: StockReservation): Promise<void> {
    await client.query(
      `INSERT INTO finos.stock_reservations (id, business_id, item_id, location_id, batch_id, quantity, reserved_for_type, reserved_for_id, status, notes, created_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (business_id, id) DO NOTHING`,
      [
        r.id,
        r.businessId,
        r.itemId,
        r.locationId,
        r.batchId ?? null,
        r.quantity.toString(),
        r.reservedForType,
        r.reservedForId,
        r.status,
        r.notes ?? null,
        r.createdAt,
        r.expiresAt ?? null,
      ],
    );
  }

  private async updateStockReservation(client: PoolClient, r: StockReservation): Promise<void> {
    await client.query(
      `UPDATE finos.stock_reservations
       SET status = $3, notes = $4, expires_at = $5
       WHERE business_id = $1 AND id = $2`,
      [r.businessId, r.id, r.status, r.notes ?? null, r.expiresAt ?? null],
    );
  }

  private async insertStockTransfer(client: PoolClient, t: StockTransfer): Promise<void> {
    await client.query(
      `INSERT INTO finos.stock_transfers (id, business_id, transfer_number, source_location_id, target_location_id, status, transfer_date, shipped_at, received_at, notes, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (business_id, id) DO NOTHING`,
      [
        t.id,
        t.businessId,
        t.transferNumber,
        t.sourceLocationId,
        t.targetLocationId,
        t.status,
        t.transferDate,
        t.shippedAt ?? null,
        t.receivedAt ?? null,
        t.notes ?? null,
        t.createdAt,
      ],
    );
    for (const line of t.lines) {
      await client.query(
        `INSERT INTO finos.stock_transfer_lines (id, business_id, transfer_id, item_id, batch_id, quantity, received_quantity, unit_value_paise, total_value_paise)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (business_id, id) DO NOTHING`,
        [
          line.id,
          t.businessId,
          t.id,
          line.itemId,
          line.batchId ?? null,
          line.quantity.toString(),
          (line.receivedQuantity ?? Decimal.zero()).toString(),
          line.unitValue?.paise ?? 0n,
          line.totalValue?.paise ?? 0n,
        ],
      );
    }
  }

  private async updateStockTransfer(client: PoolClient, t: StockTransfer): Promise<void> {
    await client.query(
      `UPDATE finos.stock_transfers
       SET status = $3, shipped_at = $4, received_at = $5, notes = $6
       WHERE business_id = $1 AND id = $2`,
      [t.businessId, t.id, t.status, t.shippedAt ?? null, t.receivedAt ?? null, t.notes ?? null],
    );
    await client.query(
      `DELETE FROM finos.stock_transfer_lines WHERE business_id = $1 AND transfer_id = $2`,
      [t.businessId, t.id],
    );
    for (const line of t.lines) {
      await client.query(
        `INSERT INTO finos.stock_transfer_lines
           (id, business_id, transfer_id, item_id, batch_id, quantity, received_quantity, unit_value_paise, total_value_paise)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          line.id,
          t.businessId,
          t.id,
          line.itemId,
          line.batchId ?? null,
          line.quantity.toString(),
          (line.receivedQuantity ?? Decimal.zero()).toString(),
          line.unitValue?.paise ?? 0n,
          line.totalValue?.paise ?? 0n,
        ],
      );
    }
  }

  private async insertMovement(client: PoolClient, m: StockMovement): Promise<void> {
    await client.query(
      `INSERT INTO finos.stock_movements (id, business_id, item_id, location_id, quantity, value_paise, source_kind, source_id, source_action, business_date, reason, batch_id, transfer_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (business_id, source_kind, source_id, source_action) DO NOTHING`,
      [
        m.id,
        m.businessId,
        m.itemId,
        m.locationId,
        m.quantity.toString(),
        m.value.paise,
        m.source.kind,
        m.source.id,
        m.source.action,
        m.businessDate,
        m.reason ?? null,
        m.batchId ?? null,
        m.transferId ?? null,
      ],
    );
  }

  private async upsertInvoice(client: PoolClient, inv: Invoice): Promise<void> {
    await client.query(
      `INSERT INTO finos.invoices (id, business_id, series_id, number, status, version, buyer_party_id, buyer_snapshot, place_of_supply, supply_type, invoice_date, due_date, notes, taxable_paise, tax_paise, total_paise, posted_at, cancelled_at, cancellation_reason, created_at, journal_ids)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       ON CONFLICT (business_id, id) DO UPDATE SET series_id = EXCLUDED.series_id, number = EXCLUDED.number, status = EXCLUDED.status, version = EXCLUDED.version, buyer_party_id = EXCLUDED.buyer_party_id, buyer_snapshot = EXCLUDED.buyer_snapshot, place_of_supply = EXCLUDED.place_of_supply, supply_type = EXCLUDED.supply_type, invoice_date = EXCLUDED.invoice_date, due_date = EXCLUDED.due_date, notes = EXCLUDED.notes, taxable_paise = EXCLUDED.taxable_paise, tax_paise = EXCLUDED.tax_paise, total_paise = EXCLUDED.total_paise, posted_at = EXCLUDED.posted_at, cancelled_at = EXCLUDED.cancelled_at, cancellation_reason = EXCLUDED.cancellation_reason, created_at = EXCLUDED.created_at, journal_ids = EXCLUDED.journal_ids`,
      [
        inv.id,
        inv.businessId,
        inv.seriesId || null,
        inv.number,
        inv.status,
        inv.version,
        inv.buyerPartyId,
        inv.buyerSnapshot ? JSON.stringify(inv.buyerSnapshot) : null,
        inv.placeOfSupply,
        inv.supplyType,
        inv.invoiceDate,
        inv.dueDate ?? null,
        inv.notes ?? null,
        inv.totals.taxable.paise,
        inv.totals.tax.paise,
        inv.totals.total.paise,
        inv.postedAt ?? null,
        inv.cancelledAt ?? null,
        inv.cancellationReason ?? null,
        inv.createdAt,
        JSON.stringify(inv.journalIds),
      ],
    );
    await client.query(`DELETE FROM finos.invoice_lines WHERE business_id = $1 AND invoice_id = $2`, [inv.businessId, inv.id]);
    for (const [lineOrder, line] of inv.lines.entries()) {
      await client.query(
        `INSERT INTO finos.invoice_lines (business_id, invoice_id, id, item_id, tax_category_id, description, hsn, quantity, unit, unit_price, discount_rate, taxable_paise, tax_paise, total_paise, cogs_paise, tax_lines, line_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          inv.businessId,
          inv.id,
          line.id,
          line.itemId ?? null,
          line.taxCategoryId ?? null,
          line.description,
          line.hsn,
          line.quantity.toString(),
          line.unit,
          line.unitPrice.toString(),
          line.discountRate.toString(),
          line.taxableValue.paise,
          line.taxAmount.paise,
          line.lineTotal.paise,
          line.cogs?.paise ?? null,
          JSON.stringify(line.taxLines),
          lineOrder,
        ],
      );
    }
  }

  private async upsertReceipt(client: PoolClient, r: Receipt): Promise<void> {
    await client.query(
      `INSERT INTO finos.receipts (id, business_id, method, amount_paise, status, business_date, received_at, provider_account_id, provider_payment_id, party_id, journal_id, reversed_by_receipt_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (business_id, id) DO UPDATE SET method = EXCLUDED.method, amount_paise = EXCLUDED.amount_paise, status = EXCLUDED.status, business_date = EXCLUDED.business_date, provider_account_id = EXCLUDED.provider_account_id, provider_payment_id = EXCLUDED.provider_payment_id, party_id = EXCLUDED.party_id, journal_id = EXCLUDED.journal_id, reversed_by_receipt_id = EXCLUDED.reversed_by_receipt_id`,
      [r.id, r.businessId, r.method, r.amount.paise, r.status, r.businessDate, r.receivedAt, r.providerAccountId ?? null, r.providerPaymentId ?? null, r.partyId ?? null, r.journalId ?? null, r.reversedByReceiptId ?? null],
    );
  }

  private async upsertAllocation(client: PoolClient, a: Allocation): Promise<void> {
    await client.query(
      `INSERT INTO finos.allocations (id, business_id, receipt_id, amount_paise, target_type, target_id, party_id, business_date, journal_id, reversed_by_allocation_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (business_id, id) DO UPDATE SET amount_paise = EXCLUDED.amount_paise, target_type = EXCLUDED.target_type, target_id = EXCLUDED.target_id, party_id = EXCLUDED.party_id, journal_id = EXCLUDED.journal_id, reversed_by_allocation_id = EXCLUDED.reversed_by_allocation_id`,
      [a.id, a.businessId, a.receiptId, a.amount.paise, a.targetType, a.targetId ?? null, a.partyId ?? null, a.businessDate, a.journalId ?? null, a.reversedByAllocationId ?? null],
    );
  }

  private async upsertBankAccount(client: PoolClient, b: BankAccount): Promise<void> {
    await client.query(
      `INSERT INTO finos.bank_accounts (id, business_id, name, ledger_account_code, account_number_masked, ifsc, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (business_id, id) DO UPDATE SET name = EXCLUDED.name, ledger_account_code = EXCLUDED.ledger_account_code, account_number_masked = EXCLUDED.account_number_masked, ifsc = EXCLUDED.ifsc, active = EXCLUDED.active`,
      [b.id, b.businessId, b.name, b.ledgerAccountCode || null, b.accountNumberMasked, b.ifsc, b.active],
    );
  }

  private async insertAudit(client: PoolClient, e: AuditEvent): Promise<void> {
    await client.query(
      `INSERT INTO finos.audit_events (id, business_id, actor_id, action, target_type, target_id, reason, before, after, at, correlation_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [e.id, e.businessId, toUuidOrNull(e.actorId), e.action, e.targetType, e.targetId, e.reason ?? null, e.before !== undefined ? JSON.stringify(e.before) : null, e.after !== undefined ? JSON.stringify(e.after) : null, e.at, e.correlationId ?? null],
    );
  }

  private async insertOutbox(client: PoolClient, m: OutboxMessage): Promise<void> {
    await client.query(
      `INSERT INTO finos.outbox (id, business_id, aggregate_type, aggregate_id, event_type, payload, sequence, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [m.id, m.businessId, m.aggregateType, m.aggregateId, m.eventType, JSON.stringify(m.payload), m.sequence?.toString() ?? null, m.createdAt],
    );
  }

  private async putIdempotency(client: PoolClient, r: IdempotencyRecord): Promise<void> {
    await client.query(
      `INSERT INTO finos.idempotency_records (business_id, operation, key, request_hash, response, expires_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (business_id, operation, key) DO UPDATE SET request_hash = EXCLUDED.request_hash, response = EXCLUDED.response, expires_at = EXCLUDED.expires_at`,
      [r.businessId, r.operation, r.key, r.requestHash, JSON.stringify(r.response), r.expiresAt, r.createdAt],
    );
  }

  private async insertOpeningItem(client: PoolClient, i: OpeningItem): Promise<void> {
    await client.query(
      `INSERT INTO finos.opening_items (id, business_id, type, party_id, reference, amount_paise, due_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (business_id, id) DO NOTHING`,
      [i.id, i.businessId, i.type, i.partyId, i.reference, i.amount.paise, i.dueDate],
    );
  }
}

// Silence unused-import warnings for types referenced only in signatures that
// are kept for future phases (credit notes, refunds, settlements, snapshots).
export type _ReservedTypes =
  | CreditNote
  | Refund
  | Settlement
  | GstSnapshot;
