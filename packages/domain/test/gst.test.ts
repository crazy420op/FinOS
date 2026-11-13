import { describe, expect, it } from "vitest";
import { Decimal } from "../src/money/decimal.js";
import {
  BIZ,
  makeCustomer,
  makeFinos,
  makeItem,
  makeSupplier,
  price,
  qty,
  rs,
} from "./helpers.js";

type Finos = ReturnType<typeof makeFinos>;

/** A direct source fact, as the sales/purchasing services insert them. */
function fact(
  input: {
    documentType?: "INVOICE" | "CREDIT_NOTE" | "BILL" | "PURCHASE_RETURN";
    documentId?: string;
    hsn?: string;
    taxable: string;
    supplyType?: "INTRASTATE" | "INTERSTATE";
    ruleId?: string;
    taxLines: Array<{ component: "CGST" | "SGST" | "IGST" | "CESS"; rate: string; amount: string }>;
    unresolvedReason?: string;
  },
) {
  return {
    businessId: BIZ,
    documentType: input.documentType ?? ("INVOICE" as const),
    documentId: input.documentId ?? "invoice-multi-hsn",
    documentDate: "2026-11-05" as const,
    ruleId: input.ruleId ?? "rule-18-inter",
    supplyType: input.supplyType ?? ("INTERSTATE" as const),
    placeOfSupplyState: "07",
    hsn: input.hsn ?? "7208",
    taxableValue: rs(input.taxable),
    taxLines: input.taxLines.map((line) => ({
      component: line.component,
      rate: Decimal.fromString(line.rate),
      amount: rs(line.amount),
    })),
    unresolvedReason: input.unresolvedReason,
  };
}

function mixedRateFacts(finos: Finos) {
  finos.store.insertTaxFact(fact({
    taxable: "100.00",
    taxLines: [{ component: "IGST", rate: "0.05", amount: "5.00" }],
  }));
  finos.store.insertTaxFact(fact({
    taxable: "200.00",
    taxLines: [{ component: "IGST", rate: "0.18", amount: "36.00" }],
  }));
  finos.store.insertTaxFact(fact({
    hsn: "7217",
    taxable: "50.00",
    taxLines: [{ component: "IGST", rate: "0.18", amount: "9.00" }],
  }));
}

describe("GST register row identity", () => {
  it("consolidates source lines by document and HSN without changing totals", () => {
    const finos = makeFinos();
    mixedRateFacts(finos);

    const register = finos.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");

    expect(register.rows).toHaveLength(2);
    expect(register.rows.map((row) => row.hsn).sort()).toEqual(["7208", "7217"]);
    expect(register.rows.find((row) => row.hsn === "7208")?.taxableValue).toEqual(
      rs("300.00"),
    );
    expect(register.rows.find((row) => row.hsn === "7208")?.taxAmount).toEqual(
      rs("41.00"),
    );
    expect(register.taxableValue).toEqual(rs("350.00"));
    expect(register.taxAmount).toEqual(rs("50.00"));
  });

  it("attributes each source fact's taxable base to its own rate bucket", () => {
    const finos = makeFinos();
    mixedRateFacts(finos);

    const register = finos.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");

    expect(
      register.buckets.map((bucket) => ({
        component: bucket.component,
        rate: bucket.rate,
        taxable: bucket.taxableValue.toString(),
        tax: bucket.taxAmount.toString(),
        documents: bucket.documentCount,
      })),
    ).toEqual([
      { component: "IGST", rate: "0.05", taxable: "100.00", tax: "5.00", documents: 1 },
      { component: "IGST", rate: "0.18", taxable: "250.00", tax: "45.00", documents: 1 },
    ]);
  });

  it("keeps same-rate lines on one bucket base and intrastate components exact", () => {
    const finos = makeFinos();
    finos.store.insertTaxFact(fact({
      documentId: "invoice-intra",
      taxable: "100.00",
      supplyType: "INTRASTATE",
      ruleId: "rule-18-intra",
      taxLines: [
        { component: "CGST", rate: "0.09", amount: "9.00" },
        { component: "SGST", rate: "0.09", amount: "9.00" },
      ],
    }));
    finos.store.insertTaxFact(fact({
      documentId: "invoice-intra",
      taxable: "200.00",
      supplyType: "INTRASTATE",
      ruleId: "rule-18-intra",
      taxLines: [
        { component: "CGST", rate: "0.09", amount: "18.00" },
        { component: "SGST", rate: "0.09", amount: "18.00" },
      ],
    }));

    const register = finos.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");

    expect(register.rows).toHaveLength(1);
    expect(register.rows[0]!.taxableValue).toEqual(rs("300.00"));
    expect(register.rows[0]!.taxAmount).toEqual(rs("54.00"));
    expect(
      register.buckets.map((bucket) => ({
        component: bucket.component,
        rate: bucket.rate,
        taxable: bucket.taxableValue.toString(),
        tax: bucket.taxAmount.toString(),
      })),
    ).toEqual([
      { component: "CGST", rate: "0.09", taxable: "300.00", tax: "27.00" },
      { component: "SGST", rate: "0.09", taxable: "300.00", tax: "27.00" },
    ]);
  });

  it("keeps exempt/empty-tax facts in totals without inventing a rate bucket", () => {
    const finos = makeFinos();
    finos.store.insertTaxFact(fact({
      taxable: "125.00",
      taxLines: [],
    }));

    const register = finos.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");

    expect(register.rows).toHaveLength(1);
    expect(register.rows[0]!.taxableValue).toEqual(rs("125.00"));
    expect(register.rows[0]!.taxAmount).toEqual(rs("0.00"));
    expect(register.taxableValue).toEqual(rs("125.00"));
    expect(register.taxAmount).toEqual(rs("0.00"));
    expect(register.buckets).toEqual([]);
    expect(register.unresolved).toEqual([]);
  });

  it("does not silently split a legacy merged fact's base across its rates", () => {
    const finos = makeFinos();
    finos.store.insertTaxFact(fact({
      documentId: "invoice-legacy",
      taxable: "300.00",
      taxLines: [
        { component: "IGST", rate: "0.05", amount: "41.00" },
      ],
      unresolvedReason: "LEGACY_DOCUMENT_TAX_LINES",
    }));

    const register = finos.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");

    expect(register.rows).toHaveLength(1);
    expect(register.rows[0]!.taxableValue).toEqual(rs("300.00"));
    expect(register.taxableValue).toEqual(rs("300.00"));
    // The legacy row cannot prove a per-rate base, so no bucket is inferred.
    expect(register.buckets).toEqual([]);
    expect(register.unresolved).toHaveLength(1);
    expect(register.unresolved[0]).toMatchObject({
      documentType: "INVOICE",
      documentId: "invoice-legacy",
      hsn: "7208",
      reason: "LEGACY_DOCUMENT_TAX_LINES",
    });
    expect(register.unresolved[0]!.taxableValue).toEqual(rs("300.00"));
    expect(register.unresolved[0]!.taxAmount).toEqual(rs("41.00"));
  });
});

describe("GST snapshot unresolved evidence", () => {
  it.each(["GSTR1", "GSTR3B"] as const)("retains the relevant unresolved facts in %s", (kind) => {
    const finos = makeFinos();
    finos.store.insertTaxFact(fact({
      documentId: "legacy-sale",
      taxable: "100.00",
      taxLines: [{ component: "IGST", rate: "0.18", amount: "18.00" }],
      unresolvedReason: "LEGACY_DOCUMENT_TAX_LINES",
    }));
    finos.store.insertTaxFact(fact({
      documentId: "legacy-purchase",
      documentType: "BILL",
      taxable: "50.00",
      taxLines: [{ component: "IGST", rate: "0.18", amount: "9.00" }],
      unresolvedReason: "LEGACY_DOCUMENT_TAX_LINES",
    }));

    const snapshot = finos.gst.createSnapshot({
      businessId: BIZ, kind, from: "2026-11-01", to: "2026-11-30",
    });

    expect(snapshot.netTaxPayable).toEqual(rs("9.00"));
    expect(snapshot.unresolved?.map((entry) => entry.documentId).sort()).toEqual(
      kind === "GSTR1" ? ["legacy-sale"] : ["legacy-purchase", "legacy-sale"],
    );
  });
});

/**
 * The service-level regression: two lines on the same document with the same
 * HSN but different tax categories. Before the fix, both rate buckets received
 * the whole consolidated HSN base.
 */
function rateSetup(finos: Finos) {
  const category5 = finos.catalogue.createTaxCategory(BIZ, "GST 5%");
  finos.store.insertTaxRule({
    id: "rule-5-intra",
    businessId: BIZ,
    taxCategoryId: category5.id,
    supplyType: "INTRASTATE",
    effectiveFrom: "2026-01-01",
    components: [
      { code: "CGST", rate: Decimal.fromString("0.025") },
      { code: "SGST", rate: Decimal.fromString("0.025") },
    ],
  });
  finos.store.insertTaxRule({
    id: "rule-5-inter",
    businessId: BIZ,
    taxCategoryId: category5.id,
    supplyType: "INTERSTATE",
    effectiveFrom: "2026-01-01",
    components: [{ code: "IGST", rate: Decimal.fromString("0.05") }],
  });
  const categoryExempt = finos.catalogue.createTaxCategory(BIZ, "Exempt");
  finos.store.insertTaxRule({
    id: "rule-exempt-intra",
    businessId: BIZ,
    taxCategoryId: categoryExempt.id,
    supplyType: "INTRASTATE",
    effectiveFrom: "2026-01-01",
    components: [],
  });
  finos.store.insertTaxRule({
    id: "rule-exempt-inter",
    businessId: BIZ,
    taxCategoryId: categoryExempt.id,
    supplyType: "INTERSTATE",
    effectiveFrom: "2026-01-01",
    components: [],
  });
  const item5 = finos.catalogue.createItem({
    businessId: BIZ,
    sku: "SKU-5",
    name: "Five percent widget",
    hsn: "7208",
    baseUnit: "NOS",
    taxCategoryId: category5.id,
  });
  const item18 = finos.catalogue.createItem({
    businessId: BIZ,
    sku: "SKU-18",
    name: "Eighteen percent widget",
    hsn: "7208",
    baseUnit: "NOS",
    taxCategoryId: finos.taxCategoryId,
  });
  const itemExempt = finos.catalogue.createItem({
    businessId: BIZ,
    sku: "SKU-EXEMPT",
    name: "Exempt widget",
    hsn: "7209",
    baseUnit: "NOS",
    taxCategoryId: categoryExempt.id,
  });
  // Sales postings reserve stock, so seed exactly what the invoice sells.
  finos.inventory.receive(
    BIZ, item5.id, finos.locationId, qty("1"), rs("100.00"),
    { kind: "OPENING_STOCK", id: "seed-5", action: "seed" }, "2026-11-01",
  );
  finos.inventory.receive(
    BIZ, item18.id, finos.locationId, qty("2"), rs("200.00"),
    { kind: "OPENING_STOCK", id: "seed-18", action: "seed" }, "2026-11-01",
  );
  finos.inventory.receive(
    BIZ, itemExempt.id, finos.locationId, qty("1"), rs("50.00"),
    { kind: "OPENING_STOCK", id: "seed-exempt", action: "seed" }, "2026-11-01",
  );
  return { item5, item18, itemExempt };
}

function bucketView(register: ReturnType<Finos["gst"]["gstr1"]>) {
  return register.buckets.map((bucket) => ({
    component: bucket.component,
    rate: bucket.rate,
    taxable: bucket.taxableValue.toString(),
    tax: bucket.taxAmount.toString(),
  }));
}

describe("GST source-fact attribution through documents", () => {
  it("keeps sales, purchases, credit notes and purchase returns exact", () => {
    const finos = makeFinos();
    const customer = makeCustomer(finos);
    const supplier = makeSupplier(finos);
    const { item5, item18, itemExempt } = rateSetup(finos);

    const invoice = finos.sales.post(
      BIZ,
      finos.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: customer.id,
        invoiceDate: "2026-11-05",
        dueDate: "2026-12-05",
        placeOfSupply: "27",
        supplyType: "INTRASTATE",
        lines: [
          { id: "il-5", itemId: item5.id, description: "Five", hsn: "7208", quantity: qty("1"), unit: "NOS", unitPrice: price("100"), discountRate: qty("0") },
          { id: "il-18", itemId: item18.id, description: "Eighteen", hsn: "7208", quantity: qty("2"), unit: "NOS", unitPrice: price("100"), discountRate: qty("0") },
          { id: "il-exempt", itemId: itemExempt.id, description: "Exempt", hsn: "7209", quantity: qty("1"), unit: "NOS", unitPrice: price("50"), discountRate: qty("0") },
        ],
      }).id,
    );
    expect(invoice.totals.taxable).toEqual(rs("350.00"));
    expect(invoice.totals.tax).toEqual(rs("41.00"));

    const sales = finos.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");
    expect(sales.rows).toHaveLength(2);
    expect(sales.rows.find((row) => row.hsn === "7208")!.taxableValue).toEqual(rs("300.00"));
    expect(sales.rows.find((row) => row.hsn === "7209")!.taxableValue).toEqual(rs("50.00"));
    expect(sales.taxableValue).toEqual(rs("350.00"));
    expect(sales.taxAmount).toEqual(rs("41.00"));
    expect(bucketView(sales)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "CGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
      { component: "SGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "SGST", rate: "0.09", taxable: "200.00", tax: "18.00" },
    ]);
    expect(sales.unresolved).toEqual([]);

    const bill = finos.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "SUP-MIXED",
      billDate: "2026-11-06",
      dueDate: "2026-11-30",
      lines: [
        { id: "bl-5", itemId: item5.id, description: "Five", hsn: "7208", quantity: qty("1"), unitPrice: price("100") },
        { id: "bl-18", itemId: item18.id, description: "Eighteen", hsn: "7208", quantity: qty("1"), unitPrice: price("100") },
      ],
    });
    expect(bill.totals.tax).toEqual(rs("23.00"));

    const purchases = finos.gst.purchaseRegister(BIZ, "2026-11-01", "2026-11-30");
    expect(purchases.rows).toHaveLength(1);
    expect(purchases.rows[0]!.taxableValue).toEqual(rs("200.00"));
    expect(purchases.taxAmount).toEqual(rs("23.00"));
    expect(bucketView(purchases)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "CGST", rate: "0.09", taxable: "100.00", tax: "9.00" },
      { component: "SGST", rate: "0.025", taxable: "100.00", tax: "2.50" },
      { component: "SGST", rate: "0.09", taxable: "100.00", tax: "9.00" },
    ]);

    finos.sales.recordCreditNote({
      businessId: BIZ,
      invoiceId: invoice.id,
      businessDate: "2026-12-05",
      reason: "Mixed-rate return",
      lines: [
        { invoiceLineId: invoice.lines[0]!.id, quantity: qty("1") },
        { invoiceLineId: invoice.lines[1]!.id, quantity: qty("1") },
      ],
    });
    const creditRegister = finos.gst.gstr1(BIZ, "2026-12-01", "2026-12-31");
    expect(creditRegister.taxableValue).toEqual(rs("-200.00"));
    expect(creditRegister.taxAmount).toEqual(rs("-23.00"));
    expect(bucketView(creditRegister)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "CGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
      { component: "SGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "SGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
    ]);

    finos.purchasing.recordPurchaseReturn({
      businessId: BIZ,
      billId: bill.id,
      businessDate: "2026-12-06",
      reason: "Mixed-rate purchase return",
      lines: [
        { billLineId: bill.lines[0]!.id, quantity: qty("1") },
        { billLineId: bill.lines[1]!.id, quantity: qty("1") },
      ],
    });
    const returnRegister = finos.gst.purchaseRegister(BIZ, "2026-12-01", "2026-12-31");
    expect(returnRegister.taxableValue).toEqual(rs("-200.00"));
    expect(returnRegister.taxAmount).toEqual(rs("-23.00"));
    expect(bucketView(returnRegister)).toEqual([
      { component: "CGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "CGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
      { component: "SGST", rate: "0.025", taxable: "-100.00", tax: "-2.50" },
      { component: "SGST", rate: "0.09", taxable: "-100.00", tax: "-9.00" },
    ]);
  });

  it("preserves source-fact identity and attribution across a cold reload", () => {
    const finos = makeFinos();
    mixedRateFacts(finos);
    const ids = finos.store.listTaxFacts(BIZ).map((entry) => entry.id);
    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(3);

    const reloaded = makeFinos();
    reloaded.store.hydrate(finos.store.snapshot());

    const register = reloaded.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");
    expect(register.taxableValue).toEqual(rs("350.00"));
    expect(register.taxAmount).toEqual(rs("50.00"));
    expect(bucketView(register)).toEqual([
      { component: "IGST", rate: "0.05", taxable: "100.00", tax: "5.00" },
      { component: "IGST", rate: "0.18", taxable: "250.00", tax: "45.00" },
    ]);
    expect(reloaded.store.listTaxFacts(BIZ).map((entry) => entry.id).sort()).toEqual([...ids].sort());
  });
});
