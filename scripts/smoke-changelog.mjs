import {
  MemoryStore,
  LedgerService,
  TaxService,
  InventoryService,
  CatalogueService,
  PartyService,
  SalesService,
  PurchasingService,
  PaymentsService,
  MigrationService,
  ReportService,
  GstService,
  BankReconciliationService,
  standardChart,
  bankAccount,
  systemClock,
  Decimal,
  Money,
} from "@finos/domain";

const BIZ = "biz-smoke";

function makeFinos() {
  const store = new MemoryStore();
  const bank = bankAccount(BIZ, "b1", "HDFC Current Account");
  store.seedAccounts([...standardChart(BIZ), bank]);
  const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });
  const tax = new TaxService(store);
  const inventory = new InventoryService(store);
  const catalogue = new CatalogueService(store);
  const parties = new PartyService(store);
  const sales = new SalesService({ store, ledger, tax, inventory, clock: systemClock });
  const purchasing = new PurchasingService({ store, ledger, tax, inventory, clock: systemClock });
  const payments = new PaymentsService({ store, ledger, clock: systemClock });
  const migration = new MigrationService({ store, ledger, inventory, clock: systemClock });
  const reports = new ReportService({ store });
  const gst = new GstService({ store, clock: systemClock });
  const banking = new BankReconciliationService({ store, ledger: store, clock: systemClock });

  const taxCategory = catalogue.createTaxCategory(BIZ, "GST 18%");
  const location = inventory.createLocation(BIZ, "Main warehouse");
  const bankRecord = banking.createBankAccount({
    businessId: BIZ,
    name: "HDFC Current Account",
    ledgerAccountCode: bank.code,
    accountNumberMasked: "XXXX4321",
    ifsc: "HDFC0000001",
  });

  store.insertTaxRule({
    id: "rule-18-intra",
    businessId: BIZ,
    taxCategoryId: taxCategory.id,
    supplyType: "INTRASTATE",
    effectiveFrom: "2026-01-01",
    components: [
      { code: "CGST", rate: Decimal.fromString("0.09"), inputEligible: true },
      { code: "SGST", rate: Decimal.fromString("0.09"), inputEligible: true },
    ],
    sourceNote: "smoke",
  });

  return { store, sales, payments, catalogue, parties, inventory, taxCategoryId: taxCategory.id, locationId: location.id, bankAccountId: bankRecord.id };
}

const finos = makeFinos();

// drain the seeding changes so we can observe only the command's changes
const seedChanges = finos.store.drainChanges();
console.log("seed changes (ops):", seedChanges.map((c) => c.op).join(", "));

const customer = finos.parties.create(
  { businessId: BIZ, name: "Acme Traders", kind: "CUSTOMER", addresses: [{ line1: "1 MG Road", city: "Pune", stateCode: "27", pincode: "411001" }] },
  "2026-11-01",
);
const item = finos.catalogue.createItem({
  businessId: BIZ,
  sku: "SKU-001",
  name: "Widget",
  hsn: "8479",
  baseUnit: "NOS",
  taxCategoryId: finos.taxCategoryId,
});

// give the item some stock so COGS can be computed
finos.inventory.receive(BIZ, item.id, finos.locationId, Decimal.fromString("100"), Money.fromPaise(50000n), { kind: "OPENING_STOCK", id: "seed-move", action: "seed:1" }, "2026-11-01", "seed");

const draft = finos.sales.createDraft({
  businessId: BIZ,
  buyerPartyId: customer.id,
  invoiceDate: "2026-11-01",
  dueDate: "2026-11-15",
  placeOfSupply: "27",
  supplyType: "INTRASTATE",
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
const posted = finos.sales.post(BIZ, draft.id);

const changes = finos.store.drainChanges();
const opCounts = {};
for (const c of changes) opCounts[c.op] = (opCounts[c.op] ?? 0) + 1;

console.log("posted invoice:", posted.number, "total:", posted.totals.total.toString());
console.log("command change ops:");
for (const [op, n] of Object.entries(opCounts)) console.log(`  ${op}: ${n}`);
console.log("changes drained -> pending count now:", finos.store.pendingChangeCount());

// Verify the golden line total: 10 * 1000 = 10000 taxable, 18% = 1800, total 11800
const expected = Money.fromRupees("11800");
if (!posted.totals.total.equals(expected)) {
  throw new Error(`Expected total ${expected}, got ${posted.totals.total}`);
}
console.log("golden total check: OK (11800)");

// Verify a journal was emitted among the changes
const hasJournal = changes.some((c) => c.op === "journal_insert");
const hasInvoice = changes.some((c) => c.op === "invoice_insert") || changes.some((c) => c.op === "invoice_update");
if (!hasJournal || !hasInvoice) throw new Error("expected journal_insert and invoice_insert/update in changes");
console.log("journal + invoice changes present: OK");
