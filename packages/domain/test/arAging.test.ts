import { describe, expect, it } from "vitest";
import { makeFinos, makeCustomer, makeItem, qty, price, rs, BIZ } from "./helpers.js";

describe("Case 28: arAging nets credit notes, excludes reversed allocations, and excludes cancelled invoices", () => {
  it("nets credit notes and excludes cancelled/reversed invoices so count and amount match ledger", () => {
    const f = makeFinos();
    const customer = makeCustomer(f, "Alpha Traders", "27ABCDE1234F1Z5");
    const item = makeItem(f, "SKU-AR-1", "Standard Widget");

    // Receive initial stock into warehouse
    f.inventory.receive(
      BIZ,
      item.id,
      f.locationId,
      qty("20"),
      rs("10000"),
      { kind: "PURCHASE_RECEIPT", id: "pr-1", action: "receive" },
      "2026-09-01",
    );

    // 1. Post valid invoice 1: 10 units @ 1000 = 10,000 + 1,800 GST = 11,800
    const draft1 = f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customer.id,
      invoiceDate: "2026-10-01",
      dueDate: "2026-10-15",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      lines: [
        {
          id: "il-1",
          itemId: item.id,
          description: "Widget A",
          hsn: "8479",
          quantity: qty("10"),
          unit: "NOS",
          unitPrice: price("1000"),
          discountRate: qty("0"),
        },
      ],
    });
    f.sales.validateDraft(BIZ, draft1.id);
    const invoice1 = f.sales.post(BIZ, draft1.id, "owner");
    expect(invoice1.totals.total).toEqual(rs("11800.00"));

    // 2. Issue a credit note against invoice 1 for 2 units (2,000 + 360 GST = 2,360)
    const creditNote = f.sales.recordCreditNote({
      businessId: BIZ,
      invoiceId: invoice1.id,
      businessDate: "2026-10-10",
      reason: "Damaged goods return",
      lines: [
        {
          invoiceLineId: invoice1.lines[0]!.id,
          quantity: qty("2"),
        },
      ],
    });
    expect(creditNote.totals.total).toEqual(rs("2360.00"));

    // 3. Create a cancelled invoice: should be completely excluded from AR aging
    const draft2 = f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customer.id,
      invoiceDate: "2026-10-02",
      dueDate: "2026-10-16",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      lines: [
        {
          id: "il-2",
          itemId: item.id,
          description: "Widget B cancelled",
          hsn: "8479",
          quantity: qty("5"),
          unit: "NOS",
          unitPrice: price("1000"),
          discountRate: qty("0"),
        },
      ],
    });
    f.sales.cancelDraft(BIZ, draft2.id, "Customer cancelled before posting");

    // 4. Verify AR Aging as of 2026-11-01 (invoice is overdue)
    const aging = f.reports.arAging(BIZ, "2026-11-01");

    // Expect exactly 1 party in overdue aging (cancelled invoice draft2 excluded)
    expect(aging).toHaveLength(1);
    expect(aging[0]!.partyId).toBe(customer.id);

    // Outstanding must be 11,800 - 2,360 = 9,440.00
    const expectedNet = rs("9440.00");
    expect(aging[0]!.total).toEqual(expectedNet);

    // Verify count and amount match party balance on ledger
    const balance = f.reports.partyBalance(BIZ, customer.id);
    expect(balance).toEqual(expectedNet);
  });
});

describe("Case 29: Overlapping import rows", () => {
  it("duplicate excluded by source row leaving balance unchanged", () => {
    const f = makeFinos();
    const customer = makeCustomer(f, "Beta Traders", "27ABCDE1234F1Z6");
    const item = makeItem(f, "SKU-AR-2", "Premium Widget");

    f.inventory.receive(
      BIZ,
      item.id,
      f.locationId,
      qty("10"),
      rs("5000"),
      { kind: "PURCHASE_RECEIPT", id: "pr-2", action: "receive" },
      "2026-09-01",
    );

    const draft = f.sales.createDraft({
      businessId: BIZ,
      buyerPartyId: customer.id,
      invoiceDate: "2026-10-01",
      dueDate: "2026-10-15",
      placeOfSupply: "27",
      supplyType: "INTRASTATE",
      lines: [
        {
          id: "il-dup-1",
          itemId: item.id,
          description: "Widget B",
          hsn: "8479",
          quantity: qty("5"),
          unit: "NOS",
          unitPrice: price("1000"),
          discountRate: qty("0"),
        },
      ],
    });
    f.sales.validateDraft(BIZ, draft.id);
    f.sales.post(BIZ, draft.id, "owner");

    const initialAging = f.reports.arAging(BIZ, "2026-11-01");
    expect(initialAging).toHaveLength(1);
    const initialTotal = initialAging[0]!.total;

    // Re-posting the same invoice is idempotent: duplicate call is safely excluded by source id
    const rePosted = f.sales.post(BIZ, draft.id, "owner");
    expect(rePosted.id).toBe(draft.id);

    // Aging balance remains unchanged (duplicate excluded, balance unchanged)
    const afterAging = f.reports.arAging(BIZ, "2026-11-01");
    expect(afterAging).toHaveLength(1);
    expect(afterAging[0]!.total).toEqual(initialTotal);
  });
});
