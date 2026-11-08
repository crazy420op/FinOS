import { describe, expect, it } from "vitest";
import { MemoryStore, type ChangeOp, type StoreChange } from "../src/store/memoryStore.js";
import { Decimal, Money } from "../src/money/index.js";
import { standardChart, bankAccount } from "../src/ledger/chart.js";
import { LedgerService, systemClock } from "../src/ledger/ledgerService.js";
import { TaxService } from "../src/tax/taxService.js";
import { InventoryService } from "../src/inventory/inventoryService.js";
import { CatalogueService } from "../src/catalogue/catalogueService.js";
import { PartyService } from "../src/parties/partyService.js";
import { SalesService } from "../src/sales/salesService.js";
import { PaymentsService } from "../src/payments/paymentsService.js";
import { BIZ, SELLER_STATE } from "./helpers.js";

function newFinos() {
  const store = new MemoryStore();
  const bank = bankAccount(BIZ, "b1", "HDFC Current Account");
  store.seedAccounts([...standardChart(BIZ), bank]);
  const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });
  const tax = new TaxService(store);
  const inventory = new InventoryService(store);
  const catalogue = new CatalogueService(store);
  const parties = new PartyService(store);
  const sales = new SalesService({ store, ledger, tax, inventory, clock: systemClock });
  const payments = new PaymentsService({ store, ledger, clock: systemClock });
  const taxCategoryId = catalogue.createTaxCategory(BIZ, "GST 18%").id;
  const location = inventory.createLocation(BIZ, "Main warehouse");
  store.insertTaxRule({
    id: "rule-18-intra",
    businessId: BIZ,
    taxCategoryId,
    supplyType: "INTRASTATE",
    effectiveFrom: "2026-01-01",
    components: [
      { code: "CGST", rate: Decimal.fromString("0.09"), inputEligible: true },
      { code: "SGST", rate: Decimal.fromString("0.09"), inputEligible: true },
    ],
  });
  return { store, catalogue, parties, inventory, sales, payments, taxCategoryId, locationId: location.id, bankCode: bank.code };
}

function countByOps(changes: StoreChange[]): Map<ChangeOp, number> {
  const counts = new Map<ChangeOp, number>();
  for (const c of changes) counts.set(c.op, (counts.get(c.op) ?? 0) + 1);
  return counts;
}

describe("MemoryStore change log", () => {
  it("drain clears the log (pendingChangeCount back to zero)", () => {
    const f = newFinos();
    expect(f.store.pendingChangeCount()).toBeGreaterThan(0);
    f.store.drainChanges();
    expect(f.store.pendingChangeCount()).toBe(0);
  });

  it("seedAccounts is one change carrying the whole chart", () => {
    const store = new MemoryStore();
    store.seedAccounts(standardChart(BIZ));
    expect(store.pendingChangeCount()).toBe(1);
    const [change] = store.drainChanges();
    expect(change!.op).toBe("accounts_seed");
    expect((change!.record as unknown[]).length).toBe(standardChart(BIZ).length);
  });

  it("golden collection flow emits exactly the expected change ops", () => {
    const f = newFinos();
    const customer = f.parties.create(
      {
        businessId: BIZ,
        name: "Acme Traders",
        kind: "CUSTOMER",
        addresses: [{ line1: "1 MG Road", city: "Pune", stateCode: SELLER_STATE, pincode: "411001" }],
      },
      "2026-11-01",
    );
    const item = f.catalogue.createItem({
      businessId: BIZ,
      sku: "SKU-001",
      name: "Widget",
      hsn: "8479",
      baseUnit: "NOS",
      taxCategoryId: f.taxCategoryId,
    });
    f.inventory.receive(
      BIZ,
      item.id,
      f.locationId,
      Decimal.fromString("100"),
      Money.fromPaise(50000n),
      { kind: "OPENING_STOCK", id: "seed-move", action: "seed:1" },
      "2026-11-01",
      "seed",
    );

    const draft = f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customer.id,
      invoiceDate: "2026-11-01",
      dueDate: "2026-11-15",
      placeOfSupply: SELLER_STATE,
      supplyType: "INTRASTATE",
      notes: "Printed on the invoice",
      lines: [
        {
          id: "l1",
          itemId: item.id,
          description: "Widget",
          hsn: "8479",
          quantity: Decimal.fromString("10"),
          unit: "NOS",
          unitPrice: Decimal.fromString("1000"),
          discountRate: Decimal.zero(),
        },
      ],
    });
    f.sales.validateDraft(BIZ, draft.id);
    const posted = f.sales.post(BIZ, draft.id);
    expect(posted.notes).toBe("Printed on the invoice");
    expect(posted.totals.total.toString()).toBe("11800.00");

    // Golden flow: partial receipt, then an over-allocation → customer advance.
    const r1 = f.payments.recordReceipt({
      businessId: BIZ,
      amount: Money.fromRupees("5000"),
      method: "BANK_TRANSFER",
      businessDate: "2026-11-02",
    });
    f.payments.allocate(BIZ, r1.id, [
      { amount: Money.fromRupees("5000"), targetType: "INVOICE", targetId: posted.id },
    ], "2026-11-02");

    const r2 = f.payments.recordReceipt({
      businessId: BIZ,
      amount: Money.fromRupees("8000"),
      method: "UPI",
      businessDate: "2026-11-03",
    });
    f.payments.allocate(BIZ, r2.id, [
      { amount: Money.fromRupees("3000"), targetType: "INVOICE", targetId: posted.id },
      { amount: Money.fromRupees("5000"), targetType: "ADVANCE", partyId: customer.id },
    ], "2026-11-03");

    const counts = countByOps(f.store.drainChanges());
    expect(counts.get("accounts_seed")).toBe(1);
    expect(counts.get("tax_category_insert")).toBe(1);
    expect(counts.get("tax_rule_insert")).toBe(1);
    expect(counts.get("location_insert")).toBe(1);
    expect(counts.get("party_insert")).toBe(1);
    expect(counts.get("item_insert")).toBe(1);
    // inventory receive + COGS consumption re-cost the item at each posting
    expect(counts.get("costing_upsert")).toBe(3);
    expect(counts.get("movement_insert")).toBe(2);
    expect(counts.get("batch_insert")).toBe(1);
    expect(counts.get("batch_costing_upsert")).toBe(3);
    // invoice numbering allocated a series, and the posting period was materialized
    expect(counts.get("series_upsert")).toBe(1);
    expect(counts.get("period_upsert")).toBe(1);
    // one journal per financial event: post + receipt1 + alloc1 + receipt2 + alloc2 (×2 lines saved once)
    expect(counts.get("journal_insert")).toBe(7);
    expect(counts.get("invoice_insert")).toBe(1);
    expect(counts.get("invoice_update")).toBe(2); // validate → POSTED (notes/title unchanged)
    expect(counts.get("receipt_insert")).toBe(2);
    expect(counts.get("allocation_insert")).toBe(3);
    expect(counts.get("tax_fact_insert")).toBe(1);
    // every financial mutation leaves an audit trail and an outbox event
    expect(counts.get("audit_insert")).toBeGreaterThan(0);
    expect(counts.get("outbox_insert")).toBeGreaterThan(0);
    // the ops map has no other surprises
    expect(countByOps(f.store.drainChanges()).size).toBe(0);
  });

  it("rollback truncates changes recorded during the failed transaction", () => {
    const f = newFinos();
    f.store.drainChanges();
    f.store.begin();
    f.store.insertTaxCategory({ id: "tc-28", businessId: BIZ, name: "GST 28%" });
    expect(f.store.pendingChangeCount()).toBe(1);
    f.store.rollback();
    expect(f.store.pendingChangeCount()).toBe(0);
  });

  it("commit keeps changes from the successful transaction", () => {
    const f = newFinos();
    f.store.drainChanges();
    f.store.begin();
    f.store.insertTaxCategory({ id: "tc-28", businessId: BIZ, name: "GST 28%" });
    f.store.commit();
    expect(f.store.pendingChangeCount()).toBe(1);
  });

  it("hydrate replaces the working set without emitting changes", () => {
    const f = newFinos();
    f.store.drainChanges();
    f.store.hydrate(emptyState());
    expect(f.store.pendingChangeCount()).toBe(0);
  });
});

/** Empty working set (mirrors MemoryStore.emptyState's shape, minus private). */
function emptyState(): Parameters<MemoryStore["hydrate"]>[0] {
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
  } as never;
}
