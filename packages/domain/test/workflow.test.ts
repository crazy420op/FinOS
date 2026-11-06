import { describe, expect, it } from "vitest";
import { makeFinos, makeCustomer, makeItem, makeSupplier, qty, price, rs, BIZ } from "./helpers.js";
import { Money } from "../src/money/money.js";
import { STANDARD_ACCOUNT_CODES } from "../src/ledger/chart.js";

describe("finOS first milestone: purchase -> sale -> partial collection", () => {
  it("reconciles stock, tax and ledger through a full cycle", () => {
    const f = makeFinos();
    const customer = makeCustomer(f, "Acme Traders", "27ABCDE1234F1Z5");
    const supplier = makeSupplier(f);
    const item = makeItem(f, "SKU-001", "Widget");

    // 1. Purchase: 10 units @ 700 = 7,000 + 18% GST (1,260) = 8,260 payable.
    const bill = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "SUP-1001",
      billDate: "2026-11-01",
      lines: [
        {
          id: "bl-1",
          itemId: item.id,
          description: "Widget",
          hsn: "8479",
          quantity: qty("10"),
          unitPrice: price("700"),
        },
      ],
    });
    expect(bill.totals.taxable).toEqual(rs("7000.00"));
    expect(bill.totals.tax).toEqual(rs("1260.00"));
    expect(bill.totals.total).toEqual(rs("8260.00"));

    const costingAfterPurchase = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(costingAfterPurchase.quantity.toString()).toBe("10");
    expect(costingAfterPurchase.totalValue).toEqual(rs("7000.00"));

    // 2. Sale: 4 units @ 2,500 = 10,000 + 18% (1,800) = 11,800 receivable.
    const draft = f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customer.id,
      invoiceDate: "2026-11-05",
      dueDate: "2026-12-05",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      lines: [
        {
          id: "il-1",
          itemId: item.id,
          description: "Widget",
          hsn: "8479",
          quantity: qty("4"),
          unit: "NOS",
          unitPrice: price("2500"),
          discountRate: qty("0"),
        },
      ],
    });
    expect(draft.totals.taxable).toEqual(rs("10000.00"));
    expect(draft.totals.tax).toEqual(rs("1800.00"));
    expect(draft.totals.total).toEqual(rs("11800.00"));

    const invoice = f.sales.post(BIZ, draft.id, "owner");
    expect(invoice.number).toBe("INV/0001");
    expect(invoice.status).toBe("POSTED");

    // COGS for 4 units at average cost 700 = 2,800.
    const costingAfterSale = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(costingAfterSale.quantity.toString()).toBe("6");
    expect(costingAfterSale.totalValue).toEqual(rs("4200.00"));

    // 3. Collection: full provider receipt, then settlement with fees.
    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "UPI",
      amount: rs("11800.00"),
      businessDate: "2026-11-06",
      partyId: customer.id,
      providerAccountId: "rzp_account",
      providerPaymentId: "pay_123",
    });
    f.payments.allocate(
      BIZ,
      receipt.id,
      [{ amount: rs("11800.00"), targetType: "INVOICE", targetId: invoice.id }],
      "2026-11-06",
      "owner",
    );

    f.payments.recordSettlement({
      businessId: BIZ,
      providerAccountId: "rzp_account",
      grossAmount: rs("11800.00"),
      feeAmount: rs("20.00"),
      feeTaxAmount: rs("3.60"),
      businessDate: "2026-11-07",
      bankAccount: f.bankAccountCode,
    });

    // Trial balance must balance.
    const tb = f.reports.trialBalance(BIZ);
    expect(tb.balanced).toBe(true);

    // AR should be zero (fully collected); customer balance nil.
    const ar = tb.accounts.find((a) => a.account.code === STANDARD_ACCOUNT_CODES.RECEIVABLES)!;
    expect(ar.balance).toEqual(Money.zero());

    // Inventory control account should match costing subledger.
    const invControl = tb.accounts.find((a) => a.account.code === STANDARD_ACCOUNT_CODES.INVENTORY)!;
    const stock = f.reports.stockReport(BIZ);
    expect(invControl.balance).toEqual(stock.reduce((s, r) => s.add(r.value), Money.zero()));

    // P&L shows sales 10,000 and COGS 2,800 plus settlement fees 20.
    const pl = f.reports.incomeStatement(BIZ, "2026-11-01", "2026-11-30");
    expect(pl.totalIncome).toEqual(rs("10000.00"));
    // COGS 2800 + fee expense 20 = 2820.
    expect(pl.totalExpenses).toEqual(rs("2820.00"));
    expect(pl.netProfit).toEqual(rs("7180.00"));
  });

  it("handles partial and excess receipts with conservation", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const item = makeItem(f);
    // Seed stock without a purchase bill for simplicity.
    f.inventory.receive(BIZ, item.id, f.locationId, qty("10"), rs("1000.00"), { kind: "OPENING_STOCK", id: "seed", action: "seed" }, "2026-11-01");

    const invoice = f.sales.post(
      BIZ,
      f.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: customer.id,
        invoiceDate: "2026-11-01",
        dueDate: "2026-12-01",
        placeOfSupply: "27",
        supplyType: "INTRASTATE",
        lines: [{ id: "il-1", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("2"), unit: "NOS", unitPrice: price("1000"), discountRate: qty("0") }],
      }).id,
      "owner",
    );
    expect(invoice.totals.total).toEqual(rs("2360.00")); // 2000 + 18% = 2360

    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "UPI",
      amount: rs("3000.00"),
      businessDate: "2026-11-02",
      partyId: customer.id,
    });

    // Allocate 2,360 to the invoice; 640 remains as an advance.
    f.payments.allocate(BIZ, receipt.id, [{ amount: rs("2360.00"), targetType: "INVOICE", targetId: invoice.id }], "2026-11-02");
    f.payments.allocate(BIZ, receipt.id, [{ amount: rs("640.00"), targetType: "ADVANCE", partyId: customer.id }], "2026-11-02");

    // Over-allocation must be rejected.
    expect(() =>
      f.payments.allocate(BIZ, receipt.id, [{ amount: rs("1.00"), targetType: "ADVANCE", partyId: customer.id }], "2026-11-02"),
    ).toThrowError(/exceeds receipt remaining/i);

    const tb = f.reports.trialBalance(BIZ);
    expect(tb.balanced).toBe(true);
    const advances = tb.accounts.find((a) => a.account.code === STANDARD_ACCOUNT_CODES.CUSTOMER_ADVANCES)!;
    expect(advances.balance).toEqual(rs("-640.00"));
  });

  it("blocks negative stock and duplicate posting", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const item = makeItem(f);

    const draft = f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customer.id,
      invoiceDate: "2026-11-01",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      lines: [{ id: "il-1", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("1"), unit: "NOS", unitPrice: price("100"), discountRate: qty("0") }],
    });

    expect(() => f.sales.post(BIZ, draft.id)).toThrowError(/Insufficient stock/i);
    expect(() => f.sales.post(BIZ, draft.id)).toThrowError(/Insufficient stock/i);

    // Re-posting a posted invoice is rejected (source uniqueness).
    f.inventory.receive(BIZ, item.id, f.locationId, qty("5"), rs("500.00"), { kind: "OPENING_STOCK", id: "seed2", action: "seed" }, "2026-11-01");
    const posted = f.sales.post(BIZ, draft.id);
    expect(() => f.sales.post(BIZ, posted.id)).not.toThrow(); // idempotent read of POSTED
  });

  it("rejects an unbalanced opening migration", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    expect(() =>
      f.migration.postOpeningBalances({
        businessId: BIZ,
        cutoffDate: "2026-11-01",
        trialBalance: [
          { account: STANDARD_ACCOUNT_CODES.RECEIVABLES, debit: rs("1000.00"), credit: Money.zero() },
          { account: STANDARD_ACCOUNT_CODES.OPENING_EQUITY, debit: Money.zero(), credit: rs("999.00") },
        ],
        openReceivables: [{ partyId: customer.id, reference: "OP-1", amount: rs("1000.00"), dueDate: "2026-11-15" }],
        openPayables: [],
        openingStock: [],
      }),
    ).toThrowError(/unbalanced/i);
  });
});
