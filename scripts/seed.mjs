// =============================================================================
// finOS — seed.mjs
// Phase 1 (plan §5): seed one demo business ("Anand Traders") through domain
// commands — not SQL inserts — flushed through WorkspaceRepo to Postgres.
//
// Run after applying all migrations:
//   node --env-file=.env scripts/seed.mjs
// Reruns are no-ops when the business already has a version greater than zero.
// =============================================================================

import {
  MemoryStore,
  LedgerService,
  TaxService,
  InventoryService,
  CatalogueService,
  PartyService,
  SalesService,
  PaymentsService,
  MigrationService,
  ReportService,
  BankReconciliationService,
  standardChart,
  bankAccount,
  systemClock,
  Decimal,
  Money,
  newId,
  STANDARD_ACCOUNT_CODES,
} from "@finos/domain";
import { Db, WorkspaceRepo } from "@finos/database";
import { NIL, v5 as uuidV5 } from "uuid";

const RESET = process.argv.includes("--reset");
if (RESET) throw new Error("--reset is disabled. Create a new disposable database for a clean seed.");
const DRY = process.argv.includes("--dry"); // run the domain layer only, no DB

const BIZ_NAME = "Anand Traders";
const BIZ = DRY ? "biz-seed-dry" : uuidV5("finos:anand-traders", NIL); // stable UUID across reruns
const CUTOFF_DATE = "2026-11-01";
const TODAY = "2026-11-05";

if (!DRY && !process.env.DATABASE_URL && !process.env.FINOS_DATABASE_URL) {
  console.error("DATABASE_URL is not set. Use: node --env-file=.env scripts/seed.mjs (or --dry to run without a database)");
  process.exit(2);
}

function makeFinos(businessId, bankName) {
  const store = new MemoryStore();
  const bank = bankAccount(businessId, "hdfc", bankName);
  store.seedAccounts([...standardChart(businessId), bank]);
  const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });
  const tax = new TaxService(store);
  const inventory = new InventoryService(store);
  const catalogue = new CatalogueService(store);
  const parties = new PartyService(store);
  const sales = new SalesService({ store, ledger, tax, inventory, clock: systemClock });
  const payments = new PaymentsService({ store, ledger, clock: systemClock });
  const migration = new MigrationService({ store, ledger, inventory, clock: systemClock });
  const reports = new ReportService({ store });
  const banking = new BankReconciliationService({ store, ledger: store, clock: systemClock });
  return { store, ledger, tax, inventory, catalogue, parties, sales, payments, migration, reports, banking, bankCode: bank.code };
}

// ---------------------------------------------------------------------------
// 1. Provision the app-level rows (not domain data): businesses + business_state
// ---------------------------------------------------------------------------
const db = DRY ? null : new Db({ connectionString: process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL });
const repo = DRY ? null : new WorkspaceRepo(db);

// businesses / business_state rows are app-level provisioning (they are not
// domain data) — plain SQL is appropriate here. Everything else is domain.
if (db) {
  await db.pool.query(
    `INSERT INTO finos.businesses (id, legal_name, gstin, state_code, name, address, state, place_of_supply, upi_id, invoice_prefix, city)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (id) DO UPDATE SET legal_name = EXCLUDED.legal_name, gstin = EXCLUDED.gstin,
       state_code = EXCLUDED.state_code, name = EXCLUDED.name, address = EXCLUDED.address,
       state = EXCLUDED.state, place_of_supply = EXCLUDED.place_of_supply,
       upi_id = EXCLUDED.upi_id, invoice_prefix = EXCLUDED.invoice_prefix, city = EXCLUDED.city`,
    [BIZ, BIZ_NAME, "27AABCA1234F1Z9", "27", BIZ_NAME, "14 LBS Marg, Mumbai 400001", "Maharashtra", "27", "anandtraders@hdfcbank", "INV", "Mumbai"],
  );
  await db.pool.query(
    `INSERT INTO finos.business_state (business_id, version) VALUES ($1, 0)
     ON CONFLICT (business_id) DO NOTHING`,
    [BIZ],
  );

  const existingVersion = await repo.getVersion(BIZ);
  if (existingVersion > 0n && !RESET) {
    console.log(`Business ${BIZ_NAME} (${BIZ}) already seeded at version ${existingVersion}. Nothing to do.`);
    await db.end();
    process.exit(0);
  }

  if (RESET) {
    await db.pool.query(
      `DELETE FROM finos.business_state WHERE business_id = $1`,
      [BIZ],
    );
    // Re-provision (below) and re-run domain commands from a version of 0.
    await db.pool.query(
      `INSERT INTO finos.business_state (business_id, version) VALUES ($1, 0) ON CONFLICT (business_id) DO UPDATE SET version = 0`,
      [BIZ],
    );
  }
}

// ---------------------------------------------------------------------------
// 2. master data + configuration (domain commands, flushed after the whole run)
// ---------------------------------------------------------------------------
const finos = makeFinos(BIZ, "HDFC Current Account");
const { store, catalogue, parties, inventory, migration, sales, payments, reports } = finos;

const slabs = [
  { name: "GST 5%", cgst: "0.025", igst: "0.05" },
  { name: "GST 12%", cgst: "0.06", igst: "0.12" },
  { name: "GST 18%", cgst: "0.09", igst: "0.18" },
  { name: "GST 28%", cgst: "0.14", igst: "0.28" },
  { name: "Exempt", cgst: "0", igst: "0" },
];
const categories = new Map(); // slab name -> taxCategoryId
for (const slab of slabs) {
  const tc = catalogue.createTaxCategory(BIZ, slab.name);
  categories.set(slab.name, tc.id);
  const components = Number(slab.cgst) === 0
    ? [{ code: "EXEMPT", rate: Decimal.fromString("0") }]
    : undefined;
  store.insertTaxRule({
    id: newId(),
    businessId: BIZ,
    taxCategoryId: tc.id,
    supplyType: "INTRASTATE",
    effectiveFrom: "2025-04-01",
    components: components ?? [
      { code: "CGST", rate: Decimal.fromString(slab.cgst), inputEligible: true },
      { code: "SGST", rate: Decimal.fromString(slab.cgst), inputEligible: true },
    ],
  });
  store.insertTaxRule({
    id: newId(),
    businessId: BIZ,
    taxCategoryId: tc.id,
    supplyType: "INTERSTATE",
    effectiveFrom: "2025-04-01",
    components: components ?? [{ code: "IGST", rate: Decimal.fromString(slab.igst), inputEligible: true }],
  });
}

const location = inventory.createLocation(BIZ, "Main warehouse");

const gstin = (stateCode, serial) => {
  const base = `${stateCode}${serial}ABCDE1F2K3Z`;
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < base.length; i++) {
    const product = chars.indexOf(base[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + product % 36;
  }
  return base + chars[(36 - sum % 36) % 36];
};
const customer1 = parties.create({
  businessId: BIZ,
  name: "Parekh Distributors",
  gstin: gstin("27", "1"),
  phone: "+919820011223",
  email: "accounts@parekhdist.example",
  creditDays: 30,
  kind: "CUSTOMER",
  addresses: [{ line1: "22 Andheri East", city: "Mumbai", stateCode: "27", pincode: "400093" }],
}, CUTOFF_DATE);
const customer2 = parties.create({
  businessId: BIZ,
  name: "Surat Textiles Pvt Ltd",
  gstin: gstin("24", "2"),
  phone: "+919898765432",
  email: "purchase@surattextiles.example",
  creditDays: 45,
  kind: "CUSTOMER",
  addresses: [{ line1: "7 Ring Road", city: "Surat", stateCode: "24", pincode: "395002" }],
}, CUTOFF_DATE);
const customer3 = parties.create({
  businessId: BIZ,
  name: "Sai Provisions",
  phone: "+919172345678",
  email: "sai.provisions@example.com",
  creditDays: 15,
  kind: "CUSTOMER", // unregistered consumer
  addresses: [{ line1: "90 Kalyan Road", city: "Thane", stateCode: "27", pincode: "421301" }],
}, CUTOFF_DATE);
const supplier1 = parties.create({
  businessId: BIZ,
  name: "Vibrant Steel Traders",
  gstin: gstin("27", "3"),
  phone: "+919833445566",
  email: "sales@vibrantsteel.example",
  creditDays: 30,
  kind: "SUPPLIER",
  addresses: [{ line1: "3 Kalbadevi", city: "Mumbai", stateCode: "27", pincode: "400002" }],
}, CUTOFF_DATE);

const itemA = catalogue.createItem({ businessId: BIZ, sku: "STL-ROD-12", name: "Steel Rod 12mm", hsn: "7214", baseUnit: "NOS", taxCategoryId: categories.get("GST 18%"), reorderLevel: 150 });
const itemB = catalogue.createItem({ businessId: BIZ, sku: "STL-SHT-2", name: "Steel Sheet 2mm", hsn: "7208", baseUnit: "NOS", taxCategoryId: categories.get("GST 18%"), reorderLevel: 80 });
const itemC = catalogue.createItem({ businessId: BIZ, sku: "BND-WIRE-18", name: "Binding Wire 18g", hsn: "7217", baseUnit: "KG", taxCategoryId: categories.get("GST 5%"), reorderLevel: 100 });
store.insertUnitConversion({ businessId: BIZ, itemId: itemB.id, fromUnit: "BOX", toUnit: "NOS", factor: Decimal.fromString("12") });

// ---------------------------------------------------------------------------
// 3. Opening balances (posted once by MigrationService: journal + open items)
// ---------------------------------------------------------------------------
// Opening stock lines must reconcile with the INVENTORY control line below.
const openingStock = [
  { itemId: itemA.id, locationId: location.id, quantity: Decimal.fromString("120"), value: Money.fromRupees("216000") }, // 1,800/nos
  { itemId: itemB.id, locationId: location.id, quantity: Decimal.fromString("200"), value: Money.fromRupees("340000") }, // 1,700/nos
  { itemId: itemC.id, locationId: location.id, quantity: Decimal.fromString("900"), value: Money.fromRupees("27000") },  // 30/kg
];
const stockTotal = openingStock.reduce((s, l) => s.add(l.value), Money.zero());
const openingReceivables = [
  { partyId: customer1.id, reference: "OB-AR-Parekh", amount: Money.fromRupees("94400"), dueDate: "2026-07-15" },
  { partyId: customer3.id, reference: "OB-AR-Sai", amount: Money.fromRupees("47200"), dueDate: "2026-08-31" },
];
const arTotal = openingReceivables.reduce((s, l) => s.add(l.amount), Money.zero());
const openingPayables = [
  // Payables detail is credit-negative (the domain's AP control reads debit − credit).
  { supplierId: supplier1.id, reference: "OB-AP-Vibrant", amount: Money.fromRupees("-177000"), dueDate: "2026-07-05" },
];
const apTotal = openingPayables.reduce((s, l) => s.add(l.amount), Money.zero());

const cash = Money.fromRupees("85000");
const bank = Money.fromRupees("2500000");
const capital = arTotal.add(stockTotal).add(apTotal).add(cash).add(bank).sub(apTotal);
// Debits: cash + bank + AR + inventory; Credits: AP + balancing equity.

migration.postOpeningBalances({
  businessId: BIZ,
  cutoffDate: CUTOFF_DATE,
  trialBalance: [
    { account: STANDARD_ACCOUNT_CODES.CASH, debit: cash, credit: Money.zero() },
    { account: finos.bankCode, debit: bank, credit: Money.zero() },
    { account: STANDARD_ACCOUNT_CODES.RECEIVABLES, debit: arTotal, credit: Money.zero() },
    { account: STANDARD_ACCOUNT_CODES.INVENTORY, debit: stockTotal, credit: Money.zero() },
    // AP is a credit balance in the ledger but the open-item detail is
    // credit-negative, so apTotal sums to -177,000 while the journal line is
    // a 177,000 credit (negate it here).
    { account: STANDARD_ACCOUNT_CODES.PAYABLES, debit: Money.zero(), credit: apTotal.negate() },
    { account: STANDARD_ACCOUNT_CODES.OPENING_EQUITY, debit: Money.zero(), credit: cash.add(bank).add(arTotal).add(stockTotal).add(apTotal) },
  ],
  openingStock,
  openReceivables: openingReceivables,
  openPayables: openingPayables,
}, "seed");

// ---------------------------------------------------------------------------
// 4. Operating activity through the domain (sales + collections golden flow)
// ---------------------------------------------------------------------------
const draft1 = sales.createDraft({
  businessId: BIZ,
  buyerPartyId: customer1.id,
  invoiceDate: "2026-11-03",
  dueDate: "2026-11-18",
  placeOfSupply: "27",
  supplyType: "INTRASTATE",
  lines: [
    { id: newId("line"), itemId: itemA.id, description: "Steel Rod 12mm", hsn: "7214", quantity: Decimal.fromString("40"), unit: "NOS", unitPrice: Decimal.fromString("1900"), discountRate: Decimal.zero() },
  ],
});
sales.validateDraft(BIZ, draft1.id);
const invoice1 = sales.post(BIZ, draft1.id, "seed");

const draft2 = sales.createDraft({
  businessId: BIZ,
  buyerPartyId: customer2.id,
  invoiceDate: "2026-11-04",
  dueDate: "2026-11-19",
  placeOfSupply: "24",
  supplyType: "INTERSTATE",
  notes: "Deliver to Surat godown.",
  lines: [
    { id: newId("line"), itemId: itemB.id, description: "Steel Sheet 2mm", hsn: "7208", quantity: Decimal.fromString("30"), unit: "NOS", unitPrice: Decimal.fromString("2050"), discountRate: Decimal.fromString("0.02") },
    { id: newId("line"), itemId: itemC.id, description: "Binding Wire 18g", hsn: "7217", quantity: Decimal.fromString("100"), unit: "KG", unitPrice: Decimal.fromString("145"), discountRate: Decimal.zero() },
  ],
});
const invoice2 = sales.post(BIZ, draft2.id, "seed");

// A draft left unposted (shows the DRAFT state in the UI).
sales.createDraft({
  businessId: BIZ,
  buyerPartyId: customer3.id,
  invoiceDate: TODAY,
  dueDate: "2026-11-30",
  placeOfSupply: "27",
  supplyType: "INTRASTATE",
  lines: [
    { id: newId("line"), itemId: itemA.id, description: "Steel Rod 12mm", hsn: "7214", quantity: Decimal.fromString("10"), unit: "NOS", unitPrice: Decimal.fromString("1900"), discountRate: Decimal.zero() },
  ],
});

// Collections: partial receipt, full receipt, and an overpayment (advance).
const receipt1 = payments.recordReceipt({
  businessId: BIZ,
  amount: Money.fromRupees("5000"),
  method: "BANK_TRANSFER",
  businessDate: "2026-11-04",
  partyId: customer1.id,
  createdBy: "seed",
});
payments.allocate(BIZ, receipt1.id, [
  { amount: Money.fromRupees("5000"), targetType: "INVOICE", targetId: invoice1.id, partyId: customer1.id },
], "2026-11-04", "seed");

const receipt2 = payments.recordReceipt({
  businessId: BIZ,
  amount: Money.fromRupees("8000"),
  method: "UPI",
  businessDate: "2026-11-05",
  partyId: customer1.id,
  createdBy: "seed",
});
payments.allocate(BIZ, receipt2.id, [
  { amount: Money.fromRupees("3000"), targetType: "INVOICE", targetId: invoice1.id, partyId: customer1.id },
  { amount: Money.fromRupees("5000"), targetType: "ADVANCE", partyId: customer1.id },
], "2026-11-05", "seed");

// ---------------------------------------------------------------------------
// 5. Flush everything through the real persistence seam
// ---------------------------------------------------------------------------
const changes = store.drainChanges();
const opCounts = {};
for (const c of changes) opCounts[c.op] = (opCounts[c.op] ?? 0) + 1;
const tb0 = finos.reports.trialBalance(BIZ);
if (!tb0.balanced) throw new Error(`Seeded trial balance is unbalanced: ${tb0.totalDebit.toString()} vs ${tb0.totalCredit.toString()}`);
console.log("Seed trial balance OK (Dr = Cr = " + tb0.totalDebit.toString() + ")");
console.log("Change ops to flush:", JSON.stringify(opCounts));

if (DRY) {
  console.log("Dry run OK — domain layer validated, database steps skipped.");
  process.exit(0);
}

const version = await repo.persist(BIZ, 0n, changes);
console.log(`business_state version → ${version}`);

// ---------------------------------------------------------------------------
// 6. Restart simulation: hydrate a FRESH store from Postgres, verify, then
//    write through it again (proves the post-restart write path).
// ---------------------------------------------------------------------------
const hydrated = await repo.hydrate(BIZ);
const roundtrip = makeFinos(BIZ, "HDFC Current Account");
roundtrip.store.hydrate(hydrated); // MemoryStore re-derives outboxSequence/openingPosted

const tb = roundtrip.reports.trialBalance(BIZ);
if (!tb.balanced) {
  throw new Error(`Hydrated trial balance is unbalanced: ${tb.totalDebit.toString()} vs ${tb.totalCredit.toString()}`);
}
console.log(`Hydrated trial balance OK (Dr = Cr = ${tb.totalDebit.toString()})`);

const invoices = roundtrip.store.listInvoices(BIZ);
const receipts = roundtrip.store.listReceipts(BIZ);
const journalCount = roundtrip.store.listJournals(BIZ).length;
const advance = roundtrip.store
  .listAllocations(BIZ)
  .filter((a) => a.targetType === "ADVANCE")
  .reduce((s, a) => s.add(a.amount), Money.zero());
console.log(`Hydrated ${invoices.length} invoices, ${receipts.length} receipts, ${journalCount} journals; customer advance ${advance.toString()}`);

if (invoices.length < 2 || journalCount < 3) {
  throw new Error("Hydration lost records — round-trip is not faithful");
}

const receiptF = roundtrip.payments.recordReceipt({
  businessId: BIZ,
  amount: Money.fromRupees("2000"),
  method: "BANK_TRANSFER",
  businessDate: "2026-11-06",
  partyId: customer2.id,
  createdBy: "seed",
});
roundtrip.payments.allocate(BIZ, receiptF.id, [
  { amount: Money.fromRupees("2000"), targetType: "INVOICE", targetId: invoice2.id, partyId: customer2.id },
], "2026-11-06", "seed");

const moreChanges = roundtrip.store.drainChanges();
const versionF = await repo.persist(BIZ, version, moreChanges);
console.log(`Second flush OK → version ${versionF}`);

const tb2 = roundtrip.reports.trialBalance(BIZ);
if (!tb2.balanced) throw new Error(`Post-restart trial balance is unbalanced: ${tb2.totalDebit.toString()} vs ${tb2.totalCredit.toString()}`);

console.log("\nSeed complete.");
console.log(`business_id: ${BIZ}`);
console.log(`trial balance: ${tb2.totalDebit.toString()} balanced (version ${versionF})`);
await db.end();
