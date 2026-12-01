import { describe, expect, it } from "vitest";
import { STANDARD_ACCOUNT_CODES } from "../src/ledger/chart.js";
import { Decimal, Money } from "../src/money/index.js";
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

/** R18: a mixed bill must not debit the whole taxable total to inventory. */
describe("R18 non-stock bill lines", () => {
  it("splits a mixed bill between inventory and expenses and keeps stock equal to the inventory debit", () => {
    const f = makeFinos();
    const supplier = makeSupplier(f);
    const item = makeItem(f);
    const bill = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "R18-MIXED",
      billDate: "2026-11-01",
      lines: [
        { id: "bl-stock", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("2"), unitPrice: price("1000") },
        { id: "bl-service", description: "Freight", hsn: "8479", quantity: qty("1"), unitPrice: price("500"), taxCategoryId: f.taxCategoryId },
      ],
    });

    expect(bill.totals.taxable).toEqual(rs("2500.00"));
    expect(bill.totals.tax).toEqual(rs("450.00"));
    const journal = f.store.getJournal(BIZ, bill.journalIds[0]!)!;
    const debit = (account: string) =>
      journal.lines.filter((line) => line.account === account).reduce((sum, line) => sum.add(line.debit), Money.zero());
    expect(debit(STANDARD_ACCOUNT_CODES.INVENTORY)).toEqual(rs("2000.00"));
    expect(debit(STANDARD_ACCOUNT_CODES.EXPENSES)).toEqual(rs("500.00"));
    expect(debit(STANDARD_ACCOUNT_CODES.INPUT_GST)).toEqual(rs("450.00"));
    expect(f.inventory.costing(BIZ, item.id, f.locationId).totalValue).toEqual(rs("2000.00"));
    expect(f.reports.trialBalance(BIZ).balanced).toBe(true);
  });

  it("does not touch inventory for a non-stock-only bill", () => {
    const f = makeFinos();
    const supplier = makeSupplier(f);
    const bill = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "R18-SERVICE",
      billDate: "2026-11-01",
      lines: [
        { id: "bl-service", description: "Freight", hsn: "8479", quantity: qty("1"), unitPrice: price("500"), taxCategoryId: f.taxCategoryId },
      ],
    });

    const journal = f.store.getJournal(BIZ, bill.journalIds[0]!)!;
    expect(journal.lines.some((line) => line.account === STANDARD_ACCOUNT_CODES.INVENTORY)).toBe(false);
    expect(journal.lines.find((line) => line.account === STANDARD_ACCOUNT_CODES.EXPENSES)!.debit).toEqual(rs("500.00"));
    expect(f.reports.trialBalance(BIZ).balanced).toBe(true);
  });

  it("reverses a non-stock line against expenses, not inventory", () => {
    const f = makeFinos();
    const supplier = makeSupplier(f);
    f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "R18-RETURN",
      billDate: "2026-11-01",
      lines: [
        { id: "bl-stock", itemId: makeItem(f, "SKU-R18", "Widget").id, description: "Widget", hsn: "8479", quantity: qty("1"), unitPrice: price("1000") },
        { id: "bl-service", description: "Freight", hsn: "8479", quantity: qty("1"), unitPrice: price("500"), taxCategoryId: f.taxCategoryId },
      ],
    });
    const returned = f.purchasing.recordPurchaseReturn({
      businessId: BIZ,
      billId: f.store.listBills(BIZ)[0]!.id,
      businessDate: "2026-11-05",
      reason: "Freight not supplied",
      lines: [{ billLineId: "bl-service", quantity: qty("1") }],
    });

    const journal = f.store.getJournal(BIZ, returned.journalId!)!;
    expect(journal.lines.some((line) => line.account === STANDARD_ACCOUNT_CODES.INVENTORY)).toBe(false);
    expect(journal.lines.find((line) => line.account === STANDARD_ACCOUNT_CODES.EXPENSES)!.credit).toEqual(rs("500.00"));
    expect(f.reports.trialBalance(BIZ).balanced).toBe(true);
  });
});

/** Confirmed accounting follow-up: reversal chronology and blank reasons. */
describe("domain reversal preconditions", () => {
  it("rejects a purchase return dated before its bill", () => {
    const f = makeFinos();
    const supplier = makeSupplier(f);
    const item = makeItem(f);
    const bill = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "CHRON-1",
      billDate: "2026-11-10",
      lines: [{ id: "bl", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("1"), unitPrice: price("100") }],
    });
    expect(() =>
      f.purchasing.recordPurchaseReturn({
        businessId: BIZ,
        billId: bill.id,
        businessDate: "2026-11-09",
        reason: "Too early",
        lines: [{ billLineId: bill.lines[0]!.id, quantity: qty("1") }],
      }),
    ).toThrowError(/cannot precede the bill/);
  });

  it("rejects a receipt reversal with a blank reason or an earlier date", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "UPI",
      amount: rs("100.00"),
      businessDate: "2026-11-10",
      partyId: customer.id,
    });

    expect(() => f.payments.reverseReceipt(BIZ, receipt.id, "2026-11-11", "  ")).toThrowError(/reason is required/);
    expect(() => f.payments.reverseReceipt(BIZ, receipt.id, "2026-11-09", "Provider reversal")).toThrowError(
      /cannot precede the receipt/,
    );
  });

  it("rejects an allocation reversal dated before its allocation", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "UPI",
      amount: rs("100.00"),
      businessDate: "2026-11-10",
      partyId: customer.id,
    });
    const allocations = f.payments.allocate(
      BIZ,
      receipt.id,
      [{ amount: rs("100.00"), targetType: "ADVANCE", partyId: customer.id }],
      "2026-11-10",
    );

    expect(() =>
      f.payments.reverseAllocation(BIZ, allocations[0]!.id, "2026-11-09", "Too early"),
    ).toThrowError(/cannot precede the allocation/);
  });
});

/** R20: settlement fee tax reaches the workpaper without claiming ITC eligibility. */
describe("R20 settlement fee tax facts", () => {
  it("reconciles recorded fee tax to the ledger without inventing a rate bucket", () => {
    const f = makeFinos();
    const settlement = f.payments.recordSettlement({
      businessId: BIZ,
      providerAccountId: "rzp-fixture",
      grossAmount: rs("1000.00"),
      feeAmount: rs("10.00"),
      feeTaxAmount: rs("1.80"),
      businessDate: "2026-11-11",
      bankAccount: f.bankAccountCode,
      reference: "R20-SET-1",
    });

    const facts = f.store.listTaxFacts(BIZ).filter((fact) => fact.documentType === "SETTLEMENT");
    expect(facts).toHaveLength(1);
    expect(facts[0]!.documentId).toBe(settlement.id);
    expect(facts[0]!.documentDate).toBe("2026-11-11");
    expect(facts[0]!.ruleId).toBeUndefined();
    expect(facts[0]!.taxableValue).toEqual(Money.zero());
    expect(facts[0]!.taxLines[0]!.amount).toEqual(rs("1.80"));

    const summary = f.gst.gstr3b(BIZ, "2026-11-01", "2026-11-30");
    expect(summary.inputTax).toEqual(rs("1.80"));
    expect(summary.inputTaxableValue).toEqual(Money.zero());
    expect(summary.inputBuckets).toEqual([]);
    expect(summary.reconciliation.inputTaxWorkpaper).toEqual(rs("1.80"));
    expect(summary.reconciliation.inputTaxLedger).toEqual(rs("1.80"));
    expect(summary.reconciliation.inputVariance).toEqual(Money.zero());
    expect(summary.reconciliation.balanced).toBe(true);
    expect(summary.unresolved.map((entry) => entry.reason)).toContain("SETTLEMENT_FEE_TAX_NO_RULE");
    expect(summary.limitations.some((line) => line.includes("settlement fee tax"))).toBe(true);
  });

  it("does not duplicate the fee tax fact when a settlement is replayed", () => {
    const f = makeFinos();
    const input = {
      businessId: BIZ,
      providerAccountId: "rzp-fixture",
      grossAmount: rs("1000.00"),
      feeAmount: rs("10.00"),
      feeTaxAmount: rs("1.80"),
      businessDate: "2026-11-11",
      bankAccount: f.bankAccountCode,
      reference: "R20-SET-2",
    };
    const first = f.payments.recordSettlement(input);
    expect(f.payments.recordSettlement(input).id).toBe(first.id);
    expect(f.store.listTaxFacts(BIZ).filter((fact) => fact.documentType === "SETTLEMENT")).toHaveLength(1);
  });
});

/** Confirmed quantity-scale follow-up at public domain inputs. */
describe("quantity scale at public inputs", () => {
  it("prorates a credit note with a quantity supplied at a different scale", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const item = makeItem(f);
    f.inventory.adjust(BIZ, item.id, f.locationId, qty("2"), "Opening stock", "2026-11-01", rs("100.00"));
    const invoice = f.sales.post(
      BIZ,
      f.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: customer.id,
        invoiceDate: "2026-11-05",
        placeOfSupply: "27",
        supplyType: "INTRASTATE",
        lines: [{ id: "il", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("2"), unit: "NOS", unitPrice: price("1000"), discountRate: qty("0") }],
      }).id,
    );

    // 0.500 supplied at scale 3 rather than the catalogue's scale 6.
    const credit = f.sales.recordCreditNote({
      businessId: BIZ,
      invoiceId: invoice.id,
      businessDate: "2026-11-06",
      reason: "Partial return",
      lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: Decimal.of(500n, 3) }],
    });
    expect(credit.totals.taxable).toEqual(rs("500.00"));
    expect(credit.totals.tax).toEqual(rs("90.00"));
  });

  it("values a stock adjustment with a quantity supplied at a different scale", () => {
    const f = makeFinos();
    const item = makeItem(f);
    f.inventory.adjust(BIZ, item.id, f.locationId, qty("2"), "Opening stock", "2026-11-01", rs("100.00"));

    // Increase by 0.500 units at scale 3; average cost is 100 per unit.
    f.inventory.adjust(BIZ, item.id, f.locationId, Decimal.of(500n, 3), "Count correction", "2026-11-02");
    const costing = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(costing.quantity.toString()).toBe("2.5");
    expect(costing.totalValue).toEqual(rs("250.00"));
  });

  it("costs a sale at the batch quantity's scale, not the caller's", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const item = makeItem(f);
    f.inventory.receive(
      BIZ,
      item.id,
      f.locationId,
      qty("10"),
      rs("1000.00"),
      { kind: "OPENING_STOCK", id: "opening-scale", action: "seed" },
      "2026-11-01",
    );
    const invoice = f.sales.post(
      BIZ,
      f.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: customer.id,
        invoiceDate: "2026-11-05",
        placeOfSupply: "27",
        supplyType: "INTRASTATE",
        lines: [{
          id: "il-scale",
          itemId: item.id,
          description: "Widget",
          hsn: "8479",
          quantity: Decimal.of(2_000n, 3),
          unit: "NOS",
          unitPrice: price("150"),
          discountRate: qty("0"),
        }],
      }).id,
    );
    expect(invoice.lines[0]!.cogs).toEqual(rs("200.00"));
    expect(f.inventory.costing(BIZ, item.id, f.locationId).totalValue).toEqual(rs("800.00"));
  });

  it("values a stock transfer dispatched at a different quantity scale", () => {
    const f = makeFinos();
    const item = makeItem(f);
    const target = f.inventory.createLocation(BIZ, "Second godown").id;
    f.inventory.receive(
      BIZ,
      item.id,
      f.locationId,
      qty("10"),
      rs("1000.00"),
      { kind: "OPENING_STOCK", id: "opening-transfer-scale", action: "seed" },
      "2026-11-01",
    );

    const transfer = f.inventory.createTransfer(BIZ, {
      sourceLocationId: f.locationId,
      targetLocationId: target,
      transferDate: "2026-11-02",
      lines: [{ id: "tl-scale", itemId: item.id, quantity: Decimal.of(2_000n, 3) }],
    });
    const shipped = f.inventory.shipTransfer(BIZ, transfer.id, "2026-11-02");
    expect(shipped.lines[0]!.unitValue).toEqual(rs("100.00"));
    expect(shipped.lines[0]!.totalValue).toEqual(rs("200.00"));

    f.inventory.receiveTransfer(BIZ, transfer.id, "2026-11-02");
    expect(f.inventory.costing(BIZ, item.id, target).totalValue).toEqual(rs("200.00"));
  });

  it("values an adjustment against a hydrated costing row at any quantity scale", () => {
    const f = makeFinos();
    const item = makeItem(f);
    f.store.upsertCosting({
      businessId: BIZ,
      itemId: item.id,
      locationId: f.locationId,
      quantity: Decimal.of(500n, 3),
      totalValue: rs("100.00"),
      updatedAt: "2026-11-01",
    });

    f.inventory.adjust(BIZ, item.id, f.locationId, Decimal.of(500n, 3), "Count correction", "2026-11-02");
    const costing = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(costing.quantity.toString()).toBe("1");
    expect(costing.totalValue).toEqual(rs("200.00"));
  });

  it("reports average cost for a hydrated costing row at any scale", () => {
    const f = makeFinos();
    const item = makeItem(f);
    f.store.upsertCosting({
      businessId: BIZ,
      itemId: item.id,
      locationId: f.locationId,
      quantity: Decimal.of(500n, 3),
      totalValue: rs("100.00"),
      updatedAt: "2026-11-02",
    });

    const row = f.reports.stockReport(BIZ).find((entry) => entry.itemId === item.id)!;
    expect(row.averageCost).toEqual(rs("200.00"));
    expect(row.value).toEqual(rs("100.00"));
  });

  it("computes tax when the effective rate is supplied at a coarser scale", () => {
    const f = makeFinos();
    const base = f.store.listTaxRules(BIZ).find((rule) => rule.supplyType === "INTRASTATE")!;
    const calculation = f.tax.calculate(rs("100.00"), {
      ...base,
      components: [{ code: "CGST", rate: Decimal.of(9n, 2), inputEligible: true }],
    });
    expect(calculation.totalTax).toEqual(rs("9.00"));
  });
});
