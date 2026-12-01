import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  BankReconciliationService,
  CatalogueService,
  Decimal,
  GstService,
  InventoryService,
  LedgerService,
  MemoryStore,
  Money,
  PartyService,
  PurchasingService,
  SalesService,
  TaxService,
  bankAccount,
  newId,
  standardChart,
  systemClock,
} from "@finos/domain";
import type { DocumentTaxFact, GstRegister, MemoryState } from "@finos/domain";
import { Db } from "../src/pool.js";
import { WorkspaceRepo } from "../src/workspaceRepo.js";

import { prepareIsolatedPostgresTestDatabase } from "./support/postgresRuntime.js";

function makeGstFinos(businessId: string) {
  const store = new MemoryStore();
  const bank = bankAccount(businessId, "gst-bank", "GST Test Bank");
  store.seedAccounts([...standardChart(businessId), bank]);
  const ledger = new LedgerService({ store, audit: store, outbox: store, clock: systemClock });
  const tax = new TaxService(store);
  const inventory = new InventoryService(store);
  const catalogue = new CatalogueService(store);
  const parties = new PartyService(store);
  const sales = new SalesService({ store, ledger, tax, inventory, clock: systemClock });
  const purchasing = new PurchasingService({ store, ledger, tax, inventory, clock: systemClock });
  const gst = new GstService({ store, clock: systemClock });
  const banking = new BankReconciliationService({ store, ledger: store, clock: systemClock });

  const category18 = catalogue.createTaxCategory(businessId, "GST 18%");
  const category5 = catalogue.createTaxCategory(businessId, "GST 5%");
  const categoryExempt = catalogue.createTaxCategory(businessId, "Exempt");
  const rules = [
    {
      id: newId(),
      businessId,
      taxCategoryId: category18.id,
      supplyType: "INTRASTATE" as const,
      effectiveFrom: "2026-01-01" as const,
      components: [
        { code: "CGST" as const, rate: Decimal.fromString("0.09") },
        { code: "SGST" as const, rate: Decimal.fromString("0.09") },
      ],
    },
    {
      id: newId(),
      businessId,
      taxCategoryId: category5.id,
      supplyType: "INTRASTATE" as const,
      effectiveFrom: "2026-01-01" as const,
      components: [
        { code: "CGST" as const, rate: Decimal.fromString("0.025") },
        { code: "SGST" as const, rate: Decimal.fromString("0.025") },
      ],
    },
    {
      id: newId(),
      businessId,
      taxCategoryId: categoryExempt.id,
      supplyType: "INTRASTATE" as const,
      effectiveFrom: "2026-01-01" as const,
      components: [],
    },
  ];
  for (const rule of rules) store.insertTaxRule(rule);
  const locationId = inventory.createLocation(businessId, "Main warehouse").id;
  const item5 = catalogue.createItem({
    businessId, sku: "SKU-5", name: "Five percent widget",
    hsn: "7208", baseUnit: "NOS", taxCategoryId: category5.id,
  });
  const item18 = catalogue.createItem({
    businessId, sku: "SKU-18", name: "Eighteen percent widget",
    hsn: "7208", baseUnit: "NOS", taxCategoryId: category18.id,
  });
  const itemExempt = catalogue.createItem({
    businessId, sku: "SKU-EXEMPT", name: "Exempt widget",
    hsn: "7209", baseUnit: "NOS", taxCategoryId: categoryExempt.id,
  });
  for (const [itemId, quantity, value] of [
    [item5.id, "1", "100.00"],
    [item18.id, "2", "200.00"],
    [itemExempt.id, "1", "50.00"],
  ] as const) {
    inventory.receive(
      businessId, itemId, locationId, Decimal.fromString(quantity), Money.fromRupees(value),
      { kind: "OPENING_STOCK", id: `seed-${itemId}`, action: "seed" }, "2026-11-01",
    );
  }
  return {
    store, ledger, tax, inventory, catalogue, parties, sales, purchasing, gst, banking,
    category18, category5, categoryExempt, rules, locationId, item5, item18, itemExempt,
    bankCode: bank.code,
  };
}

function bucketView(register: GstRegister) {
  return register.buckets.map((bucket) => ({
    component: bucket.component,
    rate: bucket.rate,
    taxable: bucket.taxableValue.toString(),
    tax: bucket.taxAmount.toString(),
  }));
}

function hydratedGst(state: MemoryState) {
  const store = new MemoryStore();
  store.hydrate(state);
  return { store, gst: new GstService({ store, clock: systemClock }) };
}

const suite: {
  admin?: Db;
  runtime?: Db;
  repo?: WorkspaceRepo;
  businessId?: string;
  state?: MemoryState;
  sourceFacts?: DocumentTaxFact[];
  ruleId?: string;
} = {};

let isolated: Awaited<ReturnType<typeof prepareIsolatedPostgresTestDatabase>> | undefined;

describe("GST source facts on isolated PostgreSQL", () => {
  beforeAll(async () => {
    isolated = await prepareIsolatedPostgresTestDatabase();
    const admin = isolated.admin;
    suite.admin = admin;
    suite.repo = new WorkspaceRepo(admin);

    const businessId = newId();
    suite.businessId = businessId;
    await admin.pool.query(
      `INSERT INTO finos.businesses (id, legal_name, name, state, place_of_supply, invoice_prefix)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [businessId, "GST Facts Co", "GST Facts Co", "Maharashtra", "27", "GSTF"],
    );
    await admin.pool.query(`INSERT INTO finos.business_state (business_id, version) VALUES ($1, 0)`, [businessId]);

    const finos = makeGstFinos(businessId);
    suite.ruleId = finos.rules[0]!.id;
    const customer = finos.parties.create({
      businessId, name: "Acme Traders", gstin: "27ABCDE1234F1Z5", kind: "CUSTOMER",
      addresses: [{ line1: "1 MG Road", city: "Pune", stateCode: "27", pincode: "411001" }],
    }, "2026-11-01");
    const supplier = finos.parties.create({
      businessId, name: "Supplier Co", kind: "SUPPLIER",
      addresses: [{ line1: "2 FC Road", city: "Pune", stateCode: "27", pincode: "411005" }],
    }, "2026-11-01");

    const invoice = finos.sales.post(businessId, finos.sales.createDraft({
      businessId,
      buyerPartyId: customer.id,
      invoiceDate: "2026-11-05",
      dueDate: "2026-12-05",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      lines: [
        { id: newId(), itemId: finos.item5.id, description: "Five", hsn: "7208", quantity: Decimal.fromString("1"), unit: "NOS", unitPrice: Decimal.fromString("100"), discountRate: Decimal.fromString("0") },
        { id: newId(), itemId: finos.item18.id, description: "Eighteen", hsn: "7208", quantity: Decimal.fromString("2"), unit: "NOS", unitPrice: Decimal.fromString("100"), discountRate: Decimal.fromString("0") },
        { id: newId(), itemId: finos.itemExempt.id, description: "Exempt", hsn: "7209", quantity: Decimal.fromString("1"), unit: "NOS", unitPrice: Decimal.fromString("50"), discountRate: Decimal.fromString("0") },
      ],
    }).id);

    const bill = finos.purchasing.postBill({
      businessId,
      supplierPartyId: supplier.id,
      supplierRef: "SUP-MIXED",
      billDate: "2026-11-06",
      dueDate: "2026-11-30",
      lines: [
        { id: newId(), itemId: finos.item5.id, description: "Five", hsn: "7208", quantity: Decimal.fromString("1"), unitPrice: Decimal.fromString("100") },
        { id: newId(), itemId: finos.item18.id, description: "Eighteen", hsn: "7208", quantity: Decimal.fromString("1"), unitPrice: Decimal.fromString("100") },
      ],
    });

    finos.sales.recordCreditNote({
      businessId,
      invoiceId: invoice.id,
      businessDate: "2026-12-05",
      reason: "Mixed-rate return",
      lines: [
        { invoiceLineId: invoice.lines[0]!.id, quantity: Decimal.fromString("1") },
        { invoiceLineId: invoice.lines[1]!.id, quantity: Decimal.fromString("1") },
      ],
    });
    finos.purchasing.recordPurchaseReturn({
      businessId,
      billId: bill.id,
      businessDate: "2026-12-06",
      reason: "Mixed-rate purchase return",
      lines: [
        { billLineId: bill.lines[0]!.id, quantity: Decimal.fromString("1") },
        { billLineId: bill.lines[1]!.id, quantity: Decimal.fromString("1") },
      ],
    });

    // R20: a provider settlement fee tax fact has no rule, no taxable base and
    // an HSN sentinel. Put it in a separate period so the register assertions
    // above stay unchanged while the append-only round trip is covered.
    finos.store.insertTaxFact({
      businessId,
      documentType: "SETTLEMENT",
      documentId: "settlement-fixture",
      documentDate: "2027-01-15",
      supplyType: "INTRASTATE",
      placeOfSupplyState: "",
      hsn: "SETTLEMENT_FEE",
      taxableValue: Money.zero(),
      taxLines: [{ component: "CGST", rate: Decimal.zero(), amount: Money.fromRupees("1.80") }],
    });

    suite.sourceFacts = finos.store.listTaxFacts(businessId);
    await suite.repo.persist(businessId, 0n, finos.store.drainChanges());
    suite.state = await suite.repo.hydrate(businessId);

    // Runtime role for append-only / tenant-isolation checks.
    suite.runtime = isolated.runtime;
  }, 60_000);

  afterAll(async () => {
    const { admin, runtime, businessId } = suite;
    if (admin && businessId) {
      for (const table of [
        "document_tax_facts", "document_tax_lines", "journal_lines", "allocations",
        "receipts", "journals", "invoice_lines", "invoices", "bills",
        "purchase_returns", "credit_notes", "costing_records", "stock_movements",
        "batch_costings", "batches", "stock_reservations", "unit_conversions",
        "audit_events", "outbox", "idempotency_records", "opening_items",
        "domain_records", "gst_snapshots", "tax_rule_versions",
        "party_addresses", "items", "tax_categories", "parties", "bank_accounts",
        "document_series", "accounting_periods", "accounts", "locations",
        "business_state",
      ]) {
        await admin.pool.query(`DELETE FROM finos.${table} WHERE business_id = $1`, [businessId]);
      }
      await admin.pool.query(`DELETE FROM finos.businesses WHERE id = $1`, [businessId]);
    }
    await isolated?.cleanup();
  });

  it("hydrates the same source-fact identities and attributes every rate exactly", () => {
    const state = suite.state!;
    const originalIds = suite.sourceFacts!.map((fact) => fact.id).sort();
    expect(originalIds.length).toBeGreaterThanOrEqual(9);
    expect(originalIds.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
    expect(state.taxFacts.map((fact) => fact.id).sort()).toEqual(originalIds);
    expect(state.taxFacts.every((fact) => fact.unresolvedReason === undefined)).toBe(true);

    const { gst } = hydratedGst(state);
    const BIZ = suite.businessId!;

    const sales = gst.gstr1(BIZ, "2026-11-01", "2026-11-30");
    expect(sales.rows).toHaveLength(2);
    expect(sales.taxableValue).toEqual(Money.fromRupees("350.00"));
    expect(sales.taxAmount).toEqual(Money.fromRupees("41.00"));
    expect(bucketView(sales)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "CGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
      { component: "SGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "SGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
    ]);
    expect(sales.unresolved).toEqual([]);

    const purchases = gst.purchaseRegister(BIZ, "2026-11-01", "2026-11-30");
    expect(purchases.taxableValue).toEqual(Money.fromRupees("200.00"));
    expect(purchases.taxAmount).toEqual(Money.fromRupees("23.00"));
    expect(bucketView(purchases)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "CGST", rate: "0.09", taxable: "100.00", tax: "9.00" },
      { component: "SGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "SGST", rate: "0.09", taxable: "100.00", tax: "9.00" },
    ]);

    const credit = gst.gstr1(BIZ, "2026-12-01", "2026-12-31");
    expect(credit.taxableValue).toEqual(Money.fromRupees("-200.00"));
    expect(credit.taxAmount).toEqual(Money.fromRupees("-23.00"));
    expect(bucketView(credit)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "CGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
      { component: "SGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "SGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
    ]);

    const purchaseReturn = gst.purchaseRegister(BIZ, "2026-12-01", "2026-12-31");
    expect(purchaseReturn.taxableValue).toEqual(Money.fromRupees("-200.00"));
    expect(purchaseReturn.taxAmount).toEqual(Money.fromRupees("-23.00"));
    expect(bucketView(purchaseReturn)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "CGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
      { component: "SGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "SGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
    ]);
  });

  it("keeps source identity and exact buckets across a cold reload", async () => {
    const state = await suite.repo!.hydrate(suite.businessId!);
    const { gst } = hydratedGst(state);
    const register = gst.gstr1(suite.businessId!, "2026-11-01", "2026-11-30");
    expect(register.taxableValue).toEqual(Money.fromRupees("350.00"));
    expect(register.taxAmount).toEqual(Money.fromRupees("41.00"));
    expect(bucketView(register)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "CGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
      { component: "SGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "SGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
    ]);
    expect(state.taxFacts.map((fact) => fact.id).sort()).toEqual(
      suite.sourceFacts!.map((fact) => fact.id).sort(),
    );
  });

  it("round-trips a settlement fee tax fact with no rule and no invented bucket", () => {
    const state = suite.state!;
    const fact = state.taxFacts.find((entry) => entry.documentType === "SETTLEMENT")!;
    expect(fact).toMatchObject({
      documentId: "settlement-fixture",
      documentDate: "2027-01-15",
      hsn: "SETTLEMENT_FEE",
      taxableValue: Money.zero(),
    });
    expect(fact.ruleId).toBeUndefined();
    expect(fact.taxLines[0]!.amount).toEqual(Money.fromRupees("1.80"));

    const { gst } = hydratedGst(state);
    const register = gst.purchaseRegister(suite.businessId!, "2027-01-01", "2027-01-31");
    expect(register.taxAmount).toEqual(Money.fromRupees("1.80"));
    expect(bucketView(register)).toEqual([]);
    expect(register.unresolved).toMatchObject([
      { documentType: "SETTLEMENT", reason: "SETTLEMENT_FEE_TAX_NO_RULE" },
    ]);
  });

  it("reports legacy merged rows as unresolved without inventing a rate bucket", async () => {
    const BIZ = suite.businessId!;
    await suite.admin!.pool.query(
      `INSERT INTO finos.document_tax_lines
         (business_id, document_type, document_id, document_date, rule_id, supply_type, place_of_supply, hsn, taxable_paise, component, rate, amount_paise)
       VALUES ($1,'INVOICE','legacy-invoice-1','2026-11-10',$2,'INTERSTATE','07','9999',30000,'IGST',0.05,4100)`,
      [BIZ, suite.ruleId!],
    );
    try {
      const state = await suite.repo!.hydrate(BIZ);
      const { gst } = hydratedGst(state);
      const register = gst.gstr1(BIZ, "2026-11-01", "2026-11-30");

      // Totals include the legacy evidence.
      expect(register.taxableValue).toEqual(Money.fromRupees("650.00"));
      expect(register.taxAmount).toEqual(Money.fromRupees("82.00"));
      // The per-rate split is unknowable, so buckets are unchanged.
      expect(bucketView(register)).toEqual([
        { component: "CGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
        { component: "CGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
        { component: "SGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
        { component: "SGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
      ]);
      expect(register.unresolved).toHaveLength(1);
      expect(register.unresolved[0]).toMatchObject({
        documentType: "INVOICE",
        documentId: "legacy-invoice-1",
        hsn: "9999",
        reason: "LEGACY_DOCUMENT_TAX_LINES",
      });
      expect(register.unresolved[0]!.taxableValue).toEqual(Money.fromRupees("300.00"));
      expect(register.unresolved[0]!.taxAmount).toEqual(Money.fromRupees("41.00"));

      const summary = gst.gstr3b(BIZ, "2026-11-01", "2026-11-30");
      expect(summary.unresolved).toHaveLength(1);
      expect(summary.netTaxPayable).toEqual(Money.fromRupees("59.00"));
      expect(summary.limitations.some((line) => line.includes("cannot prove a per-rate taxable base"))).toBe(true);

      const snapshot = gst.createSnapshot({ businessId: BIZ, kind: "GSTR1", from: "2026-11-01", to: "2026-11-30" });
      expect(snapshot.calculationVersion).toBe("SOURCE_FACT_V2");
      expect(snapshot.unresolved).toHaveLength(1);
    } finally {
      await suite.admin!.pool.query(
        `DELETE FROM finos.document_tax_lines WHERE business_id=$1 AND document_id='legacy-invoice-1'`,
        [BIZ],
      );
    }
  });

  it("grants append-only runtime access and enforces tenant isolation", async () => {
    const BIZ = suite.businessId!;
    const client = await suite.runtime!.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [BIZ]);
      const count = await client.query("SELECT count(*) AS count FROM finos.document_tax_facts");
      expect(Number(count.rows[0].count)).toBe(suite.sourceFacts!.length);
      await expect(
        client.query("UPDATE finos.document_tax_facts SET hsn = hsn WHERE business_id = $1", [BIZ]),
      ).rejects.toThrow(/permission denied/);
      await client.query("ROLLBACK");

      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [BIZ]);
      await expect(
        client.query("DELETE FROM finos.document_tax_facts WHERE business_id = $1", [BIZ]),
      ).rejects.toThrow(/permission denied/);
      await client.query("ROLLBACK");

      await client.query("BEGIN");
      await client.query("SELECT set_config('finos.business_id', $1, true)", [randomUUID()]);
      const other = await client.query("SELECT count(*) AS count FROM finos.document_tax_facts");
      expect(Number(other.rows[0].count)).toBe(0);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });
});
