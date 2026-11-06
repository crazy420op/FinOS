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
import { WorkspaceRepo } from "@finos/database";

const BIZ = "biz-flush";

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
  banking.createBankAccount({
    businessId: BIZ, name: "HDFC Current Account", ledgerAccountCode: bank.code,
    accountNumberMasked: "XXXX4321", ifsc: "HDFC0000001",
  });
  store.insertTaxRule({
    id: "rule-18-intra", businessId: BIZ, taxCategoryId: taxCategory.id, supplyType: "INTRASTATE",
    effectiveFrom: "2026-01-01",
    components: [
      { code: "CGST", rate: Decimal.fromString("0.09"), inputEligible: true },
      { code: "SGST", rate: Decimal.fromString("0.09"), inputEligible: true },
    ],
  });
  return { store, sales, payments, catalogue, parties, inventory, taxCategoryId: taxCategory.id, locationId: location.id };
}

const finos = makeFinos();
finos.store.drainChanges(); // drop seeding

const customer = finos.parties.create(
  { businessId: BIZ, name: "Acme Traders", kind: "CUSTOMER", addresses: [{ line1: "1 MG Road", city: "Pune", stateCode: "27", pincode: "411001" }] },
  "2026-11-01",
);
const item = finos.catalogue.createItem({ businessId: BIZ, sku: "SKU-001", name: "Widget", hsn: "8479", baseUnit: "NOS", taxCategoryId: finos.taxCategoryId });
finos.inventory.receive(BIZ, item.id, finos.locationId, Decimal.fromString("100"), Money.fromPaise(50000n), { kind: "OPENING_STOCK", id: "seed-move", action: "seed:1" }, "2026-11-01", "seed");

const draft = finos.sales.createDraft({
  businessId: BIZ, buyerPartyId: customer.id, invoiceDate: "2026-11-01", dueDate: "2026-11-15",
  placeOfSupply: "27", supplyType: "INTRASTATE",
  lines: [{ id: "l1", itemId: item.id, description: "Widget", hsn: "8479", quantity: Decimal.fromString("10"), unit: "NOS", unitPrice: Decimal.fromString("1000"), discountRate: Decimal.zero() }],
});
const posted = finos.sales.post(BIZ, draft.id);

// Now record a receipt + allocation (collections slice)
const receipt = finos.payments.recordReceipt({
  businessId: BIZ, receiptId: "rcpt-1", amount: Money.fromRupees("5000"), method: "BANK_TRANSFER",
  businessDate: "2026-11-02",
});
finos.payments.allocate(
  BIZ,
  receipt.id,
  [{ amount: Money.fromRupees("5000"), targetType: "INVOICE", targetId: posted.id }],
  "2026-11-02",
);

const changes = finos.store.drainChanges();

// Mock PoolClient: record queries, return empty rows.
const calls = [];
const mockClient = {
  async query(text, params) { calls.push({ text: text.split("\n")[0].trim().slice(0, 60), params: params ? params.length : 0 }); return { rows: [], rowCount: 0 }; },
};

// Construct a WorkspaceRepo with a Db whose pool is never used by flush (flush takes the client).
const repo = new WorkspaceRepo({ pool: {} });
await repo.flush(mockClient, changes);

const ops = {};
for (const c of changes) ops[c.op] = (ops[c.op] ?? 0) + 1;
console.log("ops flushed without unmapped error:", Object.keys(ops).join(", "));
console.log("total SQL statements:", calls.length);
console.log("receipt:", receipt.amount.toString(), "| invoice total:", posted.totals.total.toString());
console.log("FLUSH DISPATCH OK");
