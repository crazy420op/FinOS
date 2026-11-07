import { describe, expect, it } from "vitest";
import {
  BIZ,
  makeCustomer,
  makeFinos,
  makeInterstateCustomer,
  makeItem,
  makeSupplier,
  price,
  qty,
  rs,
} from "./helpers.js";
import { STANDARD_ACCOUNT_CODES } from "../src/ledger/chart.js";
import { Money } from "../src/money/money.js";

function purchase(f: ReturnType<typeof makeFinos>, supplierId: string, itemId: string, units = "10") {
  return f.purchasing.postBill({
    businessId: BIZ,
    supplierPartyId: supplierId,
    supplierRef: "SUP-R1",
    billDate: "2026-11-01",
    dueDate: "2026-11-30",
    lines: [
      {
        id: "bl-1",
        itemId,
        description: "Widget",
        hsn: "8479",
        quantity: qty(units),
        unitPrice: price("700"),
      },
    ],
  });
}

function sell(f: ReturnType<typeof makeFinos>, customerId: string, itemId: string, units = "4") {
  return f.sales.post(
    BIZ,
    f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customerId,
      invoiceDate: "2026-11-05",
      dueDate: "2026-12-05",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      lines: [
        {
          id: "il-1",
          itemId,
          description: "Widget",
          hsn: "8479",
          quantity: qty(units),
          unit: "NOS",
          unitPrice: price("2500"),
          discountRate: qty("0"),
        },
      ],
    }).id,
  );
}

describe("R1 commerce corrections", () => {
  it("keeps stock, tax, payables and receivables aligned through credit and purchase returns", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const supplier = makeSupplier(f);
    const item = makeItem(f);

    const bill = purchase(f, supplier.id, item.id);
    const invoice = sell(f, customer.id, item.id);

    const credit = f.sales.recordCreditNote({
      businessId: BIZ,
      invoiceId: invoice.id,
      businessDate: "2026-11-06",
      reason: "One unit returned damaged",
      lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: qty("1") }],
    });
    expect(credit.totals.taxable).toEqual(rs("2500.00"));
    expect(credit.totals.tax).toEqual(rs("450.00"));
    expect(credit.totals.total).toEqual(rs("2950.00"));
    expect(credit.number).toBe("CN/0001");

    const returned = f.purchasing.recordPurchaseReturn({
      businessId: BIZ,
      billId: bill.id,
      businessDate: "2026-11-07",
      reason: "Two units returned to supplier",
      lines: [{ billLineId: bill.lines[0]!.id, quantity: qty("2") }],
    });
    expect(returned.number).toBe("PR/0001");
    expect(returned.taxableValue).toEqual(rs("1400.00"));
    expect(returned.taxAmount).toEqual(rs("252.00"));
    expect(returned.total).toEqual(rs("1652.00"));
    expect(returned.inventoryValue).toEqual(rs("1400.00"));

    const payment = f.purchasing.recordBillPayment({
      businessId: BIZ,
      billId: bill.id,
      amount: rs("1652.00"),
      businessDate: "2026-11-08",
      reference: "UTR-9001",
    });
    expect(payment.reference).toBe("UTR-9001");
    expect(f.purchasing.billOutstanding(BIZ, bill)).toEqual(rs("4956.00"));

    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "BANK_TRANSFER",
      clearingAccount: f.bankAccountCode,
      amount: rs("8850.00"),
      businessDate: "2026-11-09",
      partyId: customer.id,
      providerAccountId: "bank-acct",
      providerPaymentId: "NEFT-9002",
    });
    f.payments.allocate(
      BIZ,
      receipt.id,
      [{ amount: rs("8850.00"), targetType: "INVOICE", targetId: invoice.id }],
      "2026-11-09",
      "owner",
    );

    const stock = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(stock.quantity.toString()).toBe("5");
    expect(stock.totalValue).toEqual(rs("3500.00"));

    const trial = f.reports.trialBalance(BIZ);
    expect(trial.balanced).toBe(true);
    const inventory = trial.accounts.find((a) => a.account.code === STANDARD_ACCOUNT_CODES.INVENTORY)!;
    expect(inventory.balance).toEqual(rs("3500.00"));
    const receivables = trial.accounts.find((a) => a.account.code === STANDARD_ACCOUNT_CODES.RECEIVABLES)!;
    expect(receivables.balance).toEqual(Money.zero());
    const payables = trial.accounts.find((a) => a.account.code === STANDARD_ACCOUNT_CODES.PAYABLES)!;
    expect(payables.balance).toEqual(rs("-4956.00"));

    const sheet = f.reports.balanceSheet(BIZ, "2026-11-30");
    expect(sheet.balanced).toBe(true);
    expect(sheet.totalAssets).toEqual(sheet.totalLiabilitiesAndEquity);

    const pl = f.reports.incomeStatement(BIZ, "2026-11-01", "2026-11-30");
    expect(pl.totalIncome).toEqual(rs("7500.00"));
    expect(pl.totalExpenses).toEqual(rs("2100.00"));
    expect(pl.netProfit).toEqual(rs("5400.00"));

    const ap = f.reports.apAging(BIZ, "2026-11-30");
    expect(ap).toHaveLength(1);
    expect(ap[0]!.total).toEqual(rs("4956.00"));
    const ar = f.reports.arAging(BIZ, "2026-11-30");
    expect(ar).toEqual([]);

    const supplierStatement = f.reports.partyStatement(BIZ, supplier.id);
    expect(supplierStatement.at(-1)!.balance).toEqual(rs("-4956.00"));

    const gstr1 = f.gst.gstr1(BIZ, "2026-11-01", "2026-11-30");
    expect(gstr1.rows).toHaveLength(2);
    expect(gstr1.taxableValue).toEqual(rs("7500.00"));
    expect(gstr1.taxAmount).toEqual(rs("1350.00"));

    const gstr3b = f.gst.gstr3b(BIZ, "2026-11-01", "2026-11-30");
    expect(gstr3b.outwardTax).toEqual(rs("1350.00"));
    expect(gstr3b.inputTax).toEqual(rs("1008.00"));
    expect(gstr3b.netTaxPayable).toEqual(rs("342.00"));
    expect(gstr3b.reconciliation.balanced).toBe(true);

    const snapshot = f.gst.createSnapshot({
      businessId: BIZ,
      kind: "GSTR3B",
      from: "2026-11-01",
      to: "2026-11-30",
      review: true,
      generatedBy: "accountant",
    });
    expect(snapshot.status).toBe("REVIEWED");
    expect(snapshot.netTaxPayable).toEqual(rs("342.00"));
    expect(f.gst.listSnapshots(BIZ)).toHaveLength(1);
  });

  it("deduplicates provider receipts and conserves allocation amounts", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const item = makeItem(f);
    f.inventory.receive(BIZ, item.id, f.locationId, qty("4"), rs("2800.00"), { kind: "OPENING_STOCK", id: "open-1", action: "seed" }, "2026-11-01");
    const invoice = sell(f, customer.id, item.id, "2"); // 5,900

    const first = f.payments.recordReceipt({
      businessId: BIZ,
      method: "UPI",
      amount: rs("5900.00"),
      businessDate: "2026-11-10",
      partyId: customer.id,
      providerAccountId: "rzp-1",
      providerPaymentId: "pay_r1",
    });
    const replay = f.payments.recordReceipt({
      businessId: BIZ,
      method: "UPI",
      amount: rs("5900.00"),
      businessDate: "2026-11-10",
      partyId: customer.id,
      providerAccountId: "rzp-1",
      providerPaymentId: "pay_r1",
      receiptId: "different-id",
    });
    expect(replay.id).toBe(first.id);
    expect(f.store.listReceipts(BIZ)).toHaveLength(1);

    expect(() =>
      f.payments.recordReceipt({
        businessId: BIZ,
        method: "UPI",
        amount: rs("1.00"),
        businessDate: "2026-11-10",
        providerAccountId: "rzp-1",
        providerPaymentId: "pay_r1",
      }),
    ).toThrowError(/different amount/i);

    expect(f.payments.invoiceOutstanding(BIZ, invoice.id)).toEqual(rs("5900.00"));
    expect(f.payments.allocationSuggestions(BIZ, first.id)).toHaveLength(1);

    f.payments.allocate(BIZ, first.id, [{ amount: rs("5900.00"), targetType: "INVOICE", targetId: invoice.id }], "2026-11-10");
    expect(f.payments.invoiceOutstanding(BIZ, invoice.id)).toEqual(Money.zero());
    expect(f.payments.unallocated(BIZ, first.id)).toEqual(Money.zero());
    expect(() =>
      f.payments.allocate(BIZ, first.id, [{ amount: rs("1.00"), targetType: "ADVANCE", partyId: customer.id }], "2026-11-10"),
    ).toThrowError(/exceeds receipt remaining/i);
  });

  it("validates supply type, duplicate bills, return bounds and invoice lifecycle", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const interstate = makeInterstateCustomer(f);
    const supplier = makeSupplier(f);
    const item = makeItem(f);

    const bill = purchase(f, supplier.id, item.id);
    expect(() => purchase(f, supplier.id, item.id)).toThrowError(/already posted/i);

    const draft = f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: interstate.id,
      invoiceDate: "2026-11-05",
      placeOfSupply: "07",
      supplyType: "INTERSTATE",
      lines: [
        {
          id: "il-1",
          itemId: item.id,
          description: "Widget",
          hsn: "8479",
          quantity: qty("1"),
          unit: "NOS",
          unitPrice: price("1000"),
          discountRate: qty("0"),
        },
      ],
    });
    expect(draft.totals.tax).toEqual(rs("180.00"));
    const validation = f.sales.validateDraft(BIZ, draft.id);
    expect(validation.totals.total).toEqual(rs("1180.00"));
    expect(f.store.getInvoice(BIZ, draft.id)!.status).toBe("VALIDATED");

    expect(() =>
      f.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: customer.id,
        invoiceDate: "2026-11-05",
        placeOfSupply: "27",
        supplyType: "INTERSTATE",
        lines: [
          {
            id: "il-2",
            itemId: item.id,
            description: "Widget",
            hsn: "8479",
            quantity: qty("1"),
            unit: "NOS",
            unitPrice: price("1000"),
            discountRate: qty("0"),
          },
        ],
      }),
    ).toThrowError(/conflicts/i);

    expect(() =>
      f.purchasing.recordPurchaseReturn({
        businessId: BIZ,
        billId: bill.id,
        businessDate: "2026-11-08",
        reason: "Too many",
        lines: [{ billLineId: bill.lines[0]!.id, quantity: qty("11") }],
      }),
    ).toThrowError(/exceeds/i);

    const posted = f.sales.post(BIZ, draft.id);
    expect(() =>
      f.sales.recordCreditNote({
        businessId: BIZ,
        invoiceId: posted.id,
        businessDate: "2026-11-09",
        reason: "Too many",
        lines: [{ invoiceLineId: posted.lines[0]!.id, quantity: qty("2") }],
      }),
    ).toThrowError(/exceeds/i);
  });

  it("posts multiple opening stock rows and blocks duplicate opening balances", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const first = makeItem(f, "SKU-A", "A");
    const second = makeItem(f, "SKU-B", "B");

    const result = f.migration.postOpeningBalances({
      businessId: BIZ,
      cutoffDate: "2026-11-01",
      trialBalance: [
        { account: STANDARD_ACCOUNT_CODES.RECEIVABLES, debit: rs("1000.00"), credit: Money.zero() },
        { account: STANDARD_ACCOUNT_CODES.INVENTORY, debit: rs("3000.00"), credit: Money.zero() },
        { account: STANDARD_ACCOUNT_CODES.OPENING_EQUITY, debit: Money.zero(), credit: rs("4000.00") },
      ],
      openReceivables: [{ partyId: customer.id, reference: "OP-1", amount: rs("1000.00"), dueDate: "2026-11-15" }],
      openPayables: [],
      openingStock: [
        { itemId: first.id, locationId: f.locationId, quantity: qty("10"), value: rs("1000.00") },
        { itemId: second.id, locationId: f.locationId, quantity: qty("20"), value: rs("2000.00") },
      ],
    });
    expect(result.openingItems).toHaveLength(1);
    expect(f.inventory.costing(BIZ, first.id, f.locationId).totalValue).toEqual(rs("1000.00"));
    expect(f.inventory.costing(BIZ, second.id, f.locationId).totalValue).toEqual(rs("2000.00"));
    expect(f.reports.stockReport(BIZ)).toHaveLength(2);
    const ar = f.reports.arAging(BIZ, "2026-11-30");
    expect(ar[0]!.total).toEqual(rs("1000.00"));

    expect(() =>
      f.migration.postOpeningBalances({
        businessId: BIZ,
        cutoffDate: "2026-11-01",
        trialBalance: [],
        openReceivables: [],
        openPayables: [],
        openingStock: [],
      }),
    ).toThrowError(/already posted/i);
  });

  it("blocks backdated movements and bounds negative adjustments", () => {
    const f = makeFinos();
    const item = makeItem(f);
    f.inventory.receive(BIZ, item.id, f.locationId, qty("5"), rs("500.00"), { kind: "OPENING_STOCK", id: "s1", action: "seed" }, "2026-11-05");
    expect(() =>
      f.inventory.receive(BIZ, item.id, f.locationId, qty("1"), rs("100.00"), { kind: "OPENING_STOCK", id: "s2", action: "seed" }, "2026-11-01"),
    ).toThrowError(/precede/i);
    expect(() => f.inventory.adjust(BIZ, item.id, f.locationId, qty("-6"), "Count", "2026-11-06")).toThrowError(/exceeds/i);
    expect(() =>
      f.inventory.issue(BIZ, item.id, f.locationId, qty("4.5"), { kind: "SALE_ISSUE", id: "sale-1", action: "issue" }, "2026-11-06"),
    ).not.toThrow();
    const after = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(after.totalValue).toEqual(rs("50.00"));
    f.inventory.issue(BIZ, item.id, f.locationId, qty("0.5"), { kind: "SALE_ISSUE", id: "sale-2", action: "issue" }, "2026-11-06");
    const empty = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(empty.quantity.isZero()).toBe(true);
    expect(empty.totalValue).toEqual(Money.zero());
  });

  it("imports, matches and summarises bank statement evidence", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const supplier = makeSupplier(f);
    const item = makeItem(f);
    const bill = purchase(f, supplier.id, item.id);
    const invoice = sell(f, customer.id, item.id);
    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "BANK_TRANSFER",
      clearingAccount: f.bankAccountCode,
      amount: rs("11800.00"),
      businessDate: "2026-11-10",
      partyId: customer.id,
      providerAccountId: "bank-acct",
      providerPaymentId: "NEFT-2001",
    });
    f.payments.allocate(BIZ, receipt.id, [{ amount: rs("11800.00"), targetType: "INVOICE", targetId: invoice.id }], "2026-11-10");
    const payment = f.purchasing.recordBillPayment({
      businessId: BIZ,
      billId: bill.id,
      amount: rs("8260.00"),
      businessDate: "2026-11-11",
      reference: "NEFT-3001",
    });

    const rows = [
      { valueDate: "2026-11-10", reference: "NEFT-2001", amount: rs("11800.00") },
      { valueDate: "2026-11-11", reference: "NEFT-3001", amount: rs("-8260.00") },
    ];
    const imported = f.banking.importStatement({
      businessId: BIZ,
      bankAccountId: f.bankAccountId,
      parserVersion: "csv-v1",
      contentHash: "hash-1",
      rows,
    });
    expect(imported.rows).toHaveLength(2);
    const duplicate = f.banking.importStatement({
      businessId: BIZ,
      bankAccountId: f.bankAccountId,
      parserVersion: "csv-v1",
      contentHash: "hash-1",
      rows,
    });
    expect(duplicate.duplicate).toBe(true);
    expect(f.store.listStatementRows(BIZ)).toHaveLength(2);

    const suggestions = f.banking.suggestions(BIZ);
    expect(suggestions).toHaveLength(2);
    const deposit = imported.rows.find((r) => r.amount.isPositive())!;
    const withdrawal = imported.rows.find((r) => r.amount.isNegative())!;
    f.banking.match(BIZ, deposit.id, "RECEIPT", receipt.id);
    f.banking.match(BIZ, withdrawal.id, "BILL_PAYMENT", payment.id);
    const summary = f.banking.summary(BIZ, f.bankAccountId);
    expect(summary.matched).toBe(2);
    expect(summary.unmatched).toBe(0);
    expect(summary.difference).toEqual(Money.zero());
    expect(() => f.banking.match(BIZ, deposit.id, "RECEIPT", receipt.id)).toThrowError(/already matched/i);

    f.banking.unmatch(BIZ, deposit.id, "wrong row");
    expect(f.banking.summary(BIZ, f.bankAccountId).unmatched).toBe(1);
    f.banking.exclude(BIZ, deposit.id, "internal transfer");
    expect(f.banking.summary(BIZ, f.bankAccountId).excluded).toBe(1);
  });

  it("produces general ledger, cash book and exception views", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const item = makeItem(f);
    f.inventory.receive(BIZ, item.id, f.locationId, qty("4"), rs("2800.00"), { kind: "OPENING_STOCK", id: "open-g", action: "seed" }, "2026-11-01");
    const invoice = sell(f, customer.id, item.id, "2");
    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "CASH",
      amount: rs("5900.00"),
      businessDate: "2026-11-10",
      partyId: customer.id,
    });
    f.payments.allocate(BIZ, receipt.id, [{ amount: rs("5900.00"), targetType: "INVOICE", targetId: invoice.id }], "2026-11-10");

    const cash = f.reports.cashBankBook(BIZ, "2026-11-01", "2026-11-30");
    expect(cash).toHaveLength(1);
    expect(cash[0]!.balance).toEqual(rs("5900.00"));
    const gl = f.reports.generalLedger(BIZ, STANDARD_ACCOUNT_CODES.SALES, "2026-11-01", "2026-11-30");
    expect(gl).toHaveLength(1);
    expect(gl[0]!.credit).toEqual(rs("5000.00"));
    const exceptions = f.reports.reconciliationExceptions(BIZ, "2026-11-30");
    expect(exceptions.some((e) => e.kind === "PENDING_PAYMENT_REQUEST")).toBe(false);
  });

  it("records supplier payments and settlement idempotently", () => {
    const f = makeFinos();
    const supplier = makeSupplier(f);
    const item = makeItem(f);
    const bill = purchase(f, supplier.id, item.id);

    const first = f.purchasing.recordBillPayment({
      businessId: BIZ,
      billId: bill.id,
      amount: rs("1000.00"),
      businessDate: "2026-11-10",
      reference: "UTR-1",
    });
    const replay = f.purchasing.recordBillPayment({
      businessId: BIZ,
      billId: bill.id,
      amount: rs("1000.00"),
      businessDate: "2026-11-10",
      reference: "UTR-1",
      paymentId: "other",
    });
    expect(replay.id).toBe(first.id);
    expect(f.store.listBillPayments(BIZ)).toHaveLength(1);

    const settlement = f.payments.recordSettlement({
      businessId: BIZ,
      providerAccountId: "rzp-1",
      grossAmount: rs("1000.00"),
      feeAmount: rs("10.00"),
      feeTaxAmount: rs("1.80"),
      businessDate: "2026-11-11",
      bankAccount: f.bankAccountCode,
      reference: "SET-1",
    });
    const settlementReplay = f.payments.recordSettlement({
      businessId: BIZ,
      providerAccountId: "rzp-1",
      grossAmount: rs("1000.00"),
      feeAmount: rs("10.00"),
      feeTaxAmount: rs("1.80"),
      businessDate: "2026-11-11",
      bankAccount: f.bankAccountCode,
      reference: "SET-1",
    });
    expect(settlementReplay.id).toBe(settlement.id);
    expect(f.reports.trialBalance(BIZ).balanced).toBe(true);
  });
});

describe("R1 correction regressions", () => {
  it("credits the cost variance when a return removes more payable than inventory value", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const supplier = makeSupplier(f);
    const item = makeItem(f);

    // 20 units on hand at a 500 moving average, but the returned bill line
    // cost 700 per unit.
    const bill = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "COST-A",
      billDate: "2026-11-01",
      lines: [{ id: "bl-a", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("10"), unitPrice: price("700") }],
    });
    f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "COST-B",
      billDate: "2026-11-01",
      lines: [{ id: "bl-b", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("10"), unitPrice: price("300") }],
    });
    f.sales.post(
      BIZ,
      f.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: customer.id,
        invoiceDate: "2026-11-03",
        placeOfSupply: "27",
        supplyType: "INTRASTATE",
        lines: [{ id: "il-cv", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("15"), unit: "NOS", unitPrice: price("2500"), discountRate: qty("0") }],
      }).id,
    );

    const returned = f.purchasing.recordPurchaseReturn({
      businessId: BIZ,
      billId: bill.id,
      businessDate: "2026-11-05",
      reason: "Price correction",
      lines: [{ billLineId: bill.lines[0]!.id, quantity: qty("5") }],
    });

    // Payable falls by the original 3,500 but only 2,500 of inventory remains:
    // the 1,000 difference must be a COGS credit, keeping the journal balanced.
    expect(returned.taxableValue).toEqual(rs("3500.00"));
    expect(returned.inventoryValue).toEqual(rs("2500.00"));
    expect(f.inventory.costing(BIZ, item.id, f.locationId).quantity.toString()).toBe("0");
    expect(f.reports.trialBalance(BIZ).balanced).toBe(true);
  });

  it("clears residual inventory value through COGS when the last units leave", () => {
    const f = makeFinos();
    const customer = makeCustomer(f);
    const supplier = makeSupplier(f);
    const item = makeItem(f);

    // 20 units at a 500 average. Returning the whole cheap bill line at 300
    // per unit removes 5,000 of book value but reduces the payable by only
    // 3,000, so 2,000 must be written off to COGS.
    const cheap = f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "RES-A",
      billDate: "2026-11-01",
      lines: [{ id: "bl-cheap", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("10"), unitPrice: price("300") }],
    });
    f.purchasing.postBill({
      businessId: BIZ,
      supplierPartyId: supplier.id,
      supplierRef: "RES-B",
      billDate: "2026-11-01",
      lines: [{ id: "bl-expensive", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("10"), unitPrice: price("700") }],
    });
    f.sales.post(
      BIZ,
      f.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: customer.id,
        invoiceDate: "2026-11-03",
        placeOfSupply: "27",
        supplyType: "INTRASTATE",
        lines: [{ id: "il-res", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("10"), unit: "NOS", unitPrice: price("2500"), discountRate: qty("0") }],
      }).id,
    );

    const returned = f.purchasing.recordPurchaseReturn({
      businessId: BIZ,
      billId: cheap.id,
      businessDate: "2026-11-05",
      reason: "Full return of cheap batch",
      lines: [{ billLineId: cheap.lines[0]!.id, quantity: qty("10") }],
    });

    expect(returned.taxableValue).toEqual(rs("3000.00"));
    expect(returned.inventoryValue).toEqual(rs("5000.00"));
    const stock = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(stock.quantity.toString()).toBe("0");
    expect(stock.totalValue).toEqual(Money.zero());
    const trial = f.reports.trialBalance(BIZ);
    expect(trial.balanced).toBe(true);
    expect(trial.accounts.find((a) => a.account.code === STANDARD_ACCOUNT_CODES.INVENTORY)!.balance).toEqual(
      Money.zero(),
    );
  });

  it("rejects allocating a receipt against another customer's invoice or advance", () => {
    const f = makeFinos();
    const payer = makeCustomer(f, "Payer Co");
    const other = makeCustomer(f, "Other Co");
    const item = makeItem(f);
    f.inventory.receive(BIZ, item.id, f.locationId, qty("2"), rs("200.00"), { kind: "OPENING_STOCK", id: "alloc-open", action: "seed" }, "2026-11-01");
    const invoice = f.sales.post(
      BIZ,
      f.sales.createDraft({
        businessId: BIZ,
        buyerPartyId: other.id,
        invoiceDate: "2026-11-02",
        placeOfSupply: "27",
        supplyType: "INTRASTATE",
        lines: [{ id: "il-alloc", itemId: item.id, description: "Widget", hsn: "8479", quantity: qty("1"), unit: "NOS", unitPrice: price("100"), discountRate: qty("0") }],
      }).id,
    );
    const receipt = f.payments.recordReceipt({
      businessId: BIZ,
      method: "CASH",
      amount: rs("118.00"),
      businessDate: "2026-11-03",
      partyId: payer.id,
    });

    expect(() =>
      f.payments.allocate(BIZ, receipt.id, [{ amount: rs("118.00"), targetType: "INVOICE", targetId: invoice.id }], "2026-11-03"),
    ).toThrowError(/receipt party/i);
    expect(() =>
      f.payments.allocate(BIZ, receipt.id, [{ amount: rs("118.00"), targetType: "ADVANCE", partyId: other.id }], "2026-11-03"),
    ).toThrowError(/receipt party/i);
    expect(f.payments.allocatedPaise(BIZ, receipt.id)).toEqual(Money.zero());
  });

  it("returns a zero costing view on read without persisting it", () => {
    const f = makeFinos();
    const item = makeItem(f);
    f.store.drainChanges();

    const view = f.inventory.costing(BIZ, item.id, f.locationId);
    expect(view.quantity.toString()).toBe("0");
    expect(view.totalValue).toEqual(Money.zero());
    expect(f.store.pendingChangeCount()).toBe(0);
    expect(f.store.getCosting(BIZ, item.id, f.locationId)).toBeUndefined();
  });
});
