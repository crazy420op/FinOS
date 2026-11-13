import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BankReconciliationService,
  CatalogueService,
  Decimal,
  InventoryService,
  LedgerService,
  MigrationService,
  Money,
  MemoryStore,
  PartyService,
  PaymentsService,
  PurchasingService,
  ReportService,
  SalesService,
  TaxService,
  newId,
  standardChart,
  bankAccount,
  systemClock,
} from "@finos/domain";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Db } from "../src/pool.js";
import { WorkspaceRepo, VersionConflictError } from "../src/workspaceRepo.js";
import type { StoreChange } from "@finos/domain";

// ---------------------------------------------------------------------------
// Runs only against a real Postgres — CI provides a service container via
// FINOS_TEST_DATABASE_URL. Locally the suite is skipped.
// ---------------------------------------------------------------------------
const DATABASE_URL = process.env.FINOS_TEST_DATABASE_URL ?? "";

function makeFinos(businessId: string) {
  const store = new MemoryStore();
  const bank = bankAccount(businessId, "hdfc-ci", "HDFC Current Account");
  store.seedAccounts([...standardChart(businessId), bank]);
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
  const banking = new BankReconciliationService({ store, ledger: store, clock: systemClock });
  const taxCategoryId = catalogue.createTaxCategory(businessId, "GST 18%").id;
  const locationId = inventory.createLocation(businessId, "Main warehouse").id;
  banking.createBankAccount({
    businessId,
    name: "HDFC Current Account",
    ledgerAccountCode: bank.code,
    accountNumberMasked: "XXXX4321",
    ifsc: "HDFC0000001",
  });
  store.insertTaxRule({
    id: newId(),
    businessId,
    taxCategoryId,
    supplyType: "INTRASTATE",
    effectiveFrom: "2026-01-01",
    components: [
      { code: "CGST", rate: Decimal.fromString("0.09"), inputEligible: true },
      { code: "SGST", rate: Decimal.fromString("0.09"), inputEligible: true },
    ],
  });
  store.insertTaxRule({
    id: newId(),
    businessId,
    taxCategoryId,
    supplyType: "INTERSTATE",
    effectiveFrom: "2026-01-01",
    components: [{ code: "IGST", rate: Decimal.fromString("0.18"), inputEligible: true }],
  });
  return {
    store, ledger, tax, inventory, catalogue, parties, sales, purchasing,
    payments, migration, reports, banking, taxCategoryId, locationId, bankCode: bank.code,
  };
}

const suite: {
  db?: Db;
  repo?: WorkspaceRepo;
  businessId?: string;
  changes?: StoreChange[];
  version?: bigint;
  receipt1Id?: string;
  receipt2Id?: string;
  invoice1Id?: string;
  accountCount?: number;
} = {};

describe.skipIf(!DATABASE_URL)("WorkspaceRepo Postgres round-trip", () => {
  it("allows only one of two concurrent first commits for a business", async () => {
    const id = newId();
    await suite.db!.pool.query("INSERT INTO finos.businesses (id, legal_name, name) VALUES ($1, $2, $2)", [id, "Concurrent test"]);
    const connections = await Promise.all([suite.db!.pool.connect(), suite.db!.pool.connect()]);
    connections.forEach(connection => connection.release());
    try {
      const outcomes = await Promise.allSettled([
        new WorkspaceRepo(suite.db!).persist(id, 0n, []),
        new WorkspaceRepo(suite.db!).persist(id, 0n, []),
      ]);
      expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
      const failure = outcomes.find(result => result.status === "rejected");
      expect(failure?.status === "rejected" && failure.reason).toBeInstanceOf(VersionConflictError);
      expect(await suite.repo!.getVersion(id)).toBe(1n);
    } finally {
      await suite.db!.pool.query("DELETE FROM finos.business_state WHERE business_id = $1", [id]);
      await suite.db!.pool.query("DELETE FROM finos.businesses WHERE id = $1", [id]);
    }
  });

  it("rejects email addresses that differ only by case", async () => {
    const id = newId();
    const email = `case-${id}@example.test`;
    try {
      await suite.db!.pool.query("INSERT INTO finos.users (id, email) VALUES ($1, $2)", [id, email.toUpperCase()]);
      await expect(suite.db!.pool.query("INSERT INTO finos.users (id, email) VALUES ($1, $2)", [newId(), email])).rejects.toMatchObject({ code: "23505" });
    } finally {
      await suite.db!.pool.query("DELETE FROM finos.users WHERE id = $1", [id]);
    }
  });

  beforeAll(async () => {
    const db = new Db({ connectionString: DATABASE_URL });
    const repo = new WorkspaceRepo(db);
    suite.db = db;
    suite.repo = repo;

    // Exercise the real ordered/checksummed runner instead of reapplying DDL
    // blindly or maintaining a second migration list in the test suite.
    execFileSync(process.execPath, [fileURLToPath(new URL("../../../scripts/migrate.mjs", import.meta.url))], {
      env: { ...process.env, FINOS_DATABASE_URL: DATABASE_URL },
      timeout: 45_000,
    });

    const BIZ = newId();
    suite.businessId = BIZ;
    await db.pool.query(
      `INSERT INTO finos.businesses (id, legal_name, name, state, place_of_supply, upi_id, invoice_prefix)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [BIZ, "Roundtrip Testing Co", "Roundtrip Testing Co", "Maharashtra", "27", "rt@hdfcbank", "RT"],
    );
    await db.pool.query(`INSERT INTO finos.business_state (business_id, version) VALUES ($1, 0)`, [BIZ]);

    const finos = makeFinos(BIZ);
    const customer1 = finos.parties.create({
      businessId: BIZ,
      name: "Acme Traders",
      gstin: "27ABCDE1234F1Z5",
      kind: "CUSTOMER",
      addresses: [{ line1: "1 MG Road", city: "Pune", stateCode: "27", pincode: "411001" }],
    }, "2026-11-01");
    const customer2 = finos.parties.create({
      businessId: BIZ,
      name: "Surat Textiles",
      gstin: "24BBCDE1234F1Z5",
      kind: "CUSTOMER",
      addresses: [{ line1: "7 Ring Road", city: "Surat", stateCode: "24", pincode: "395002" }],
    }, "2026-11-01");
    const supplier1 = finos.parties.create({
      businessId: BIZ,
      name: "Vibrant Steel",
      gstin: "27CBCDE1234F1Z5",
      kind: "SUPPLIER",
      addresses: [{ line1: "3 Kalbadevi", city: "Mumbai", stateCode: "27", pincode: "400002" }],
    }, "2026-11-01");
    const item1 = finos.catalogue.createItem({ businessId: BIZ, sku: "SKU-1", name: "Widget", hsn: "8479", baseUnit: "NOS", taxCategoryId: finos.taxCategoryId });
    const item2 = finos.catalogue.createItem({ businessId: BIZ, sku: "SKU-2", name: "Sheet", hsn: "7208", baseUnit: "NOS", taxCategoryId: finos.taxCategoryId });

    // Opening balances (journal + open items + stock, posted exactly once).
    const stockValue = Money.fromRupees("265000");
    const openingStock = [
      { itemId: item1.id, locationId: finos.locationId, quantity: Decimal.fromString("100"), value: Money.fromRupees("180000") },
      { itemId: item2.id, locationId: finos.locationId, quantity: Decimal.fromString("50"), value: Money.fromRupees("85000") },
    ];
    const openReceivables = [{ partyId: customer1.id, reference: "OB-1", amount: Money.fromRupees("5000"), dueDate: "2026-07-01" }];
    // Payables detail is entered credit-negative to match the control balance
    // (the domain's AP control reads debit − credit).
    const openPayables = [{ supplierId: supplier1.id, reference: "OB-2", amount: Money.fromRupees("-8000"), dueDate: "2026-07-01" }];
    finos.migration.postOpeningBalances({
      businessId: BIZ,
      cutoffDate: "2026-11-01",
      trialBalance: [
        { account: "1000", debit: Money.fromRupees("20000"), credit: Money.zero() },
        { account: finos.bankCode, debit: Money.fromRupees("400000"), credit: Money.zero() },
        { account: "1300", debit: Money.fromRupees("5000"), credit: Money.zero() },
        { account: "1400", debit: stockValue, credit: Money.zero() },
        { account: "2000", debit: Money.zero(), credit: Money.fromRupees("8000") },
        { account: "3000", debit: Money.zero(), credit: Money.fromRupees("682000") },
      ],
      openingStock,
      openReceivables,
      openPayables,
    }, "test");

    // Golden sales flow: invoice 10×1,000 @5% discount, 18% intra-state.
    const draft = finos.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customer1.id,
      invoiceDate: "2026-11-02",
      dueDate: "2026-11-17",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      notes: "Ship by road",
      lines: [
        { id: newId(), itemId: item1.id, description: "Widget", hsn: "8479", quantity: Decimal.fromString("10"), unit: "NOS", unitPrice: Decimal.fromString("1000"), discountRate: Decimal.fromString("0.05") },
      ],
    });
    finos.sales.validateDraft(BIZ, draft.id);
    const invoice1 = finos.sales.post(BIZ, draft.id, "test");
    suite.invoice1Id = invoice1.id;

    // Partial receipt 5,000, then an over-allocation → 5,800 advance, 1,200 invoice.
    const receipt1 = finos.payments.recordReceipt({
      businessId: BIZ,
      amount: Money.fromRupees("5000"),
      method: "BANK_TRANSFER",
      businessDate: "2026-11-03",
    });
    finos.payments.allocate(BIZ, receipt1.id, [
      { amount: Money.fromRupees("5000"), targetType: "INVOICE", targetId: invoice1.id, partyId: customer1.id },
    ], "2026-11-03");

    const receipt2 = finos.payments.recordReceipt({
      businessId: BIZ,
      amount: Money.fromRupees("7000"),
      method: "UPI",
      businessDate: "2026-11-04",
    });
    finos.payments.allocate(BIZ, receipt2.id, [
      { amount: Money.fromRupees("1200"), targetType: "INVOICE", targetId: invoice1.id, partyId: customer1.id },
      { amount: Money.fromRupees("5800"), targetType: "ADVANCE", partyId: customer1.id },
    ], "2026-11-04");
    suite.receipt1Id = receipt1.id;
    suite.receipt2Id = receipt2.id;

    suite.changes = finos.store.drainChanges();
    suite.version = await repo.persist(BIZ, 0n, suite.changes);
    suite.accountCount = (await repo.hydrate(BIZ)).accounts.length;
  }, 60_000);

  it("flushes the seeded flow and bumps version to 1", () => {
    expect(suite.version).toBe(1n);
    expect(suite.changes!.length).toBeGreaterThan(20);
  });

  it("hydrates a faithful working set", async () => {
    const state = await suite.repo!.hydrate(suite.businessId!);
    const BIZ = suite.businessId!;

    expect(state.accounts.length).toBe(suite.accountCount);
    expect(state.accounts.every((a) => a.businessId === BIZ)).toBe(true);
    const customers = state.parties.map((p) => p.name);
    expect(customers).toEqual(expect.arrayContaining(["Acme Traders", "Surat Textiles", "Vibrant Steel"]));
    const customer1 = state.parties.find((p) => p.name === "Acme Traders")!;
    expect(customer1.gstin).toBe("27ABCDE1234F1Z5");
    expect(customer1.addresses[0]).toMatchObject({ city: "Pune", stateCode: "27" });

    const items = state.items.map((i) => i.sku);
    expect(items).toEqual(expect.arrayContaining(["SKU-1", "SKU-2"]));

    const invoice1 = state.invoices.find((i) => i.id === suite.invoice1Id)!;
    // 10 × 1,000 with 5% discount → taxable 9,500 + 18% CGST/SGST → 11,210.00
    expect(invoice1.totals.taxable.paise.toString()).toBe("950000");
    expect(invoice1.totals.total.paise.toString()).toBe("1121000");
    expect(invoice1.status).toBe("POSTED");
    expect(invoice1.notes).toBe("Ship by road");
    expect(invoice1.buyerSnapshot!.name).toBe("Acme Traders");
    const line = invoice1.lines[0]!;
    expect(line.taxLines.map((t) => ({ component: t.component, amount: t.amount.paise })).sort((a, b) => a.component.localeCompare(b.component)))
      .toEqual([{ component: "CGST", amount: 85500n }, { component: "SGST", amount: 85500n }]);
    expect(line.discountRate.toString()).toBe(Decimal.fromString("0.05").toString());
    expect(line.cogs!.paise.toString()).toBe("1800000"); // 10 × 1,800 opening cost

    // Receipts and allocations
    expect(state.receipts.some((r) => r.id === suite.receipt1Id)).toBe(true);
    const r2Allocations = state.allocations.filter((a) => a.receiptId === suite.receipt2Id);
    expect(r2Allocations.map((a) => a.targetType).sort()).toEqual(["ADVANCE", "INVOICE"]);
    const advance = r2Allocations.find((a) => a.targetType === "ADVANCE")!;
    expect(advance.amount.paise.toString()).toBe("580000");

    // Journals and append-only immutability of the ledger
    for (const journal of state.journals) {
      const debits = journal.lines.reduce((s, l) => s + l.debit.paise, 0n);
      const credits = journal.lines.reduce((s, l) => s + l.credit.paise, 0n);
      expect(debits).toBe(credits);
    }

    // Derived index: opening balances were posted once (post-restart guard).
    expect(state.openingPosted.has(BIZ)).toBe(true);
  });

  it("balances the trial balance after hydration", async () => {
    const state = await suite.repo!.hydrate(suite.businessId!);
    const store = new MemoryStore();
    store.hydrate(state);
    const tb = new ReportService({ store }).trialBalance(suite.businessId!);
    expect(tb.balanced).toBe(true);
    // Openings 690,000.00 + invoice AR 11,210.00 + COGS 18,000.00 +
    // receipt/allocation moves 14,000.00 (every balanced move grows both sides) → 743,210.00
    expect(tb.totalDebit.paise.toString()).toBe("74321000");
    expect(tb.totalCredit.paise.toString()).toBe("74321000");
  });

  it("runs a post-restart command through the hydrated store", async () => {
    const state = await suite.repo!.hydrate(suite.businessId!);
    const finos2 = makeFinos(suite.businessId!);
    finos2.store.hydrate(state);

    // Write again after the "restart": a second invoice for customer 2.
    const customer2 = finos2.store.listParties(suite.businessId!).find((p) => p.name === "Surat Textiles")!;
    const item2 = finos2.store.listItems(suite.businessId!).find((i) => i.sku === "SKU-2")!;
    const draft = finos2.sales.createDraft({
      businessId: suite.businessId!,
      buyerPartyId: customer2.id,
      invoiceDate: "2026-11-05",
      placeOfSupply: "24",
      supplyType: "INTERSTATE",
      lines: [
        { id: newId(), itemId: item2.id, description: "Sheet", hsn: "7208", quantity: Decimal.fromString("5"), unit: "NOS", unitPrice: Decimal.fromString("2000"), discountRate: Decimal.zero() },
      ],
    });
    const invoice2 = finos2.sales.post(suite.businessId!, draft.id, "test2");

    const version = await suite.repo!.persist(suite.businessId!, suite.version!, finos2.store.drainChanges());
    expect(version).toBe(2n);

    const state2 = await suite.repo!.hydrate(suite.businessId!);
    expect(state2.invoices.some((i) => i.id === invoice2.id)).toBe(true);
  });

  it("throws VersionConflictError when the version moved under us", async () => {
    await expect(suite.repo!.persist(suite.businessId!, 999n, [])).rejects.toBeInstanceOf(VersionConflictError);
  });

  it("persists the audit trail", async () => {
    const state = await suite.repo!.hydrate(suite.businessId!);
    expect(state.audit.length).toBeGreaterThan(0);
    expect(state.audit.every((e) => e.businessId === suite.businessId)).toBe(true);
  });

  afterAll(async () => {
    if (!suite.db || !suite.repo) return;
    // FK-safe cleanup order, including the migration 016 inventory children.
    const BIZ = suite.businessId!;
    for (const table of [
      "journal_lines",
      "allocations",
      "receipts",
      "journals",
      "invoice_lines",
      "invoices",
      "document_tax_facts",
      "document_tax_lines",
      "audit_events",
      "outbox",
      "idempotency_records",
      "opening_items",
      "costing_records",
      "stock_movements",
      "stock_transfer_lines",
      "stock_transfers",
      "stock_reservations",
      "batch_costings",
      "batches",
      "unit_conversions",
      "tax_rule_versions",
      "party_addresses",
      "items",
      "tax_categories",
      "parties",
      "bank_accounts",
      "document_series",
      "accounting_periods",
      "accounts",
      "locations",
      "business_state",
    ]) {
      await suite.db.pool.query(`DELETE FROM finos.${table} WHERE business_id = $1`, [BIZ]);
    }
    await suite.db.pool.query(`DELETE FROM finos.businesses WHERE id = $1`, [BIZ]);
    await suite.db.end();
  });
});
