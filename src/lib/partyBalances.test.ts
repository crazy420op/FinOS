import { describe, expect, it } from "vitest";
import { buildPartyBalanceIndex, type PartyBalanceInput } from "./partyBalances";
import { partyPayable, partyReceivable } from "./store";
import type { Bill, Invoice, Party, Receipt } from "./types";

type StoreState = Parameters<typeof partyReceivable>[1];

const LINE = {
  itemId: "item-1",
  description: "Synthetic line",
  hsn: "9999",
  qty: 1,
  rate: 10_000,
  taxRate: 18,
  taxable: 10_000,
  cgst: 900,
  sgst: 900,
  igst: 0,
  total: 11_800,
};

function makeParty(id: string, overrides: Partial<Party> = {}): Party {
  return {
    id,
    name: `Party ${id}`,
    type: "customer",
    city: "Pune",
    state: "Maharashtra",
    placeOfSupply: "27-Maharashtra",
    creditDays: 30,
    openingReceivable: 0,
    openingPayable: 0,
    createdAt: "2026-04-01",
    ...overrides,
  };
}

function makeInvoice(id: string, partyId: string, overrides: Partial<Invoice> = {}): Invoice {
  return {
    id,
    number: `INV-${id}`,
    partyId,
    partySnapshot: { name: `Party ${partyId}`, placeOfSupply: "27-Maharashtra" },
    date: "2026-10-10",
    status: "posted",
    lines: [LINE],
    taxable: 10_000,
    cgst: 900,
    sgst: 900,
    igst: 0,
    total: 11_800,
    allocated: 0,
    cogs: 5_000,
    isInterState: false,
    createdAt: "2026-10-10T12:00:00Z",
    ...overrides,
  };
}

function makeBill(id: string, partyId: string, overrides: Partial<Bill> = {}): Bill {
  return {
    id,
    number: `BILL-${id}`,
    partyId,
    partySnapshot: { name: `Party ${partyId}`, placeOfSupply: "27-Maharashtra" },
    date: "2026-10-10",
    status: "posted",
    lines: [LINE],
    taxable: 10_000,
    cgst: 900,
    sgst: 900,
    igst: 0,
    total: 9_000,
    allocated: 0,
    createdAt: "2026-10-10T12:00:00Z",
    ...overrides,
  };
}

function makeReceipt(id: string, partyId: string, overrides: Partial<Receipt> = {}): Receipt {
  return {
    id,
    number: `RCPT-${id}`,
    partyId,
    invoiceIds: [],
    date: "2026-10-10",
    amount: 5_000,
    method: "upi",
    status: "verified",
    allocated: 0,
    createdAt: "2026-10-10T12:00:00Z",
    ...overrides,
  };
}

function asStoreState(input: PartyBalanceInput): StoreState {
  return input as unknown as StoreState;
}

function baselineTotals(input: PartyBalanceInput) {
  const state = asStoreState(input);
  return {
    receivable: input.parties.reduce(
      (sum, party) => sum + Math.max(0, partyReceivable(party.id, state)),
      0,
    ),
    payable: input.parties.reduce(
      (sum, party) => sum + Math.max(0, partyPayable(party.id, state)),
      0,
    ),
  };
}

describe("buildPartyBalanceIndex", () => {
  it("matches the store helpers for every party and clamped totals", () => {
    const parties = [
      makeParty("p1", { openingReceivable: 12_345, openingPayable: 7_654 }),
      makeParty("p2", {
        type: "supplier",
        openingReceivable: -1_200,
        openingPayable: 20_000,
      }),
      makeParty("p3", { type: "both", openingReceivable: 100, openingPayable: 200 }),
      makeParty("p3", {
        type: "both",
        openingReceivable: 999_999,
        openingPayable: 888_888,
      }),
      makeParty("p4", { openingReceivable: -50_000, openingPayable: -25_000 }),
      makeParty("p5"),
    ];

    const invoices = [
      makeInvoice("i1", "p1"),
      makeInvoice("i2", "p1", { total: 10_000, credited: 2_500, allocated: 3_000 }),
      makeInvoice("i5", "p3", { total: 5_000, allocated: 1_000 }),
      makeInvoice("i6", "missing-party", { total: 999_999 }),
      makeInvoice("i7", "p2", { total: 300, credited: 100, allocated: 50 }),
    ];

    const bills = [
      makeBill("b1", "p2"),
      makeBill("b2", "p2", { total: 4_500, allocated: 1_500, returned: 250 }),
      makeBill("b3", "p3", { total: 700, allocated: 700, returned: 0 }),
      makeBill("b4", "missing-party", { total: 12_345 }),
    ];

    const receipts = [
      makeReceipt("r1", "p1", { amount: 400 }),
      makeReceipt("r2", "p1", { invoiceIds: ["i1"], amount: 999 }),
      makeReceipt("r3", "p2", { amount: 700 }),
      makeReceipt("r4", "p3", { amount: 50, invoiceIds: [] }),
      makeReceipt("r5", "missing-party", { amount: 1_000 }),
      makeReceipt("r6", "p2", { invoiceIds: ["b1"], amount: 100 }),
    ];

    const input = { parties, invoices, bills, receipts };
    const index = buildPartyBalanceIndex(input);
    const state = asStoreState(input);

    for (const party of parties) {
      const balance = index.byPartyId.get(party.id);
      expect(balance).toBeDefined();
      expect(balance!.receivable).toBe(partyReceivable(party.id, state));
      expect(balance!.payable).toBe(partyPayable(party.id, state));
    }

    const totals = baselineTotals(input);
    expect(index.totalReceivable).toBe(totals.receivable);
    expect(index.totalPayable).toBe(totals.payable);
    expect(index.byPartyId.has("missing-party")).toBe(false);
    expect(index.byPartyId.size).toBe(5);
  });

  it("keeps advances, credited invoices, returned bills and negative openings signed", () => {
    const parties = [
      makeParty("customer", {
        type: "both",
        openingReceivable: -1_000,
        openingPayable: 500,
      }),
    ];
    const invoices = [
      makeInvoice("i1", "customer", {
        total: 10_000,
        credited: 1_000,
        allocated: 4_000,
      }),
    ];
    const bills = [
      makeBill("b1", "customer", { total: 3_000, allocated: 500, returned: 250 }),
    ];
    const receipts = [
      makeReceipt("advance", "customer", { invoiceIds: [], amount: 2_000 }),
      makeReceipt("allocated", "customer", {
        invoiceIds: ["i1"],
        amount: 1_500,
      }),
    ];

    const index = buildPartyBalanceIndex({ parties, invoices, bills, receipts });

    // -1,000 + (10,000 - 1,000) - 4,000 - 2,000
    expect(index.byPartyId.get("customer")!.receivable).toBe(2_000);
    // 500 + 3,000 - 500 - 250
    expect(index.byPartyId.get("customer")!.payable).toBe(2_750);
    expect(index.totalReceivable).toBe(2_000);
    expect(index.totalPayable).toBe(2_750);
  });

  it("clamps negatives per party before adding, matching the totals cards", () => {
    const parties = [
      makeParty("positive", {
        openingReceivable: 10_000,
        openingPayable: 20_000,
      }),
      makeParty("negative", { openingReceivable: -10, openingPayable: -20 }),
    ];
    const input = { parties, invoices: [], bills: [], receipts: [] };
    const index = buildPartyBalanceIndex(input);

    expect(index.byPartyId.get("negative")).toEqual({
      receivable: -10,
      payable: -20,
    });
    expect(index.totalReceivable).toBe(10_000);
    expect(index.totalPayable).toBe(20_000);
  });

  it("preserves fractional floating-point addition order", () => {
    const parties = [
      makeParty("fractional", {
        openingReceivable: 1e15,
        openingPayable: 1e15,
      }),
    ];
    const invoices = [
      makeInvoice("i1", "fractional", {
        total: 1e15,
        credited: 0.1,
        allocated: 0.2,
      }),
      makeInvoice("i2", "fractional", {
        total: 1e15,
        credited: 0.2,
        allocated: 0.1,
      }),
      makeInvoice("i3", "fractional", {
        total: -1e15,
        credited: 0,
        allocated: 1e-7,
      }),
    ];
    const bills = [
      makeBill("b1", "fractional", {
        total: 1e15,
        allocated: 0.1,
        returned: 0.2,
      }),
      makeBill("b2", "fractional", {
        total: -1e15,
        allocated: 0,
        returned: 1e-7,
      }),
    ];
    const receipts = [
      makeReceipt("r1", "fractional", { amount: 0.1 }),
      makeReceipt("r2", "fractional", { amount: 0.2 }),
      makeReceipt("r3", "fractional", { amount: -0.3 }),
    ];

    const input = { parties, invoices, bills, receipts };
    const index = buildPartyBalanceIndex(input);
    const totals = baselineTotals(input);
    const state = asStoreState(input);

    expect(index.byPartyId.get("fractional")!.receivable).toBe(
      partyReceivable("fractional", state),
    );
    expect(index.byPartyId.get("fractional")!.payable).toBe(
      partyPayable("fractional", state),
    );
    expect(index.totalReceivable).toBe(totals.receivable);
    expect(index.totalPayable).toBe(totals.payable);
  });

  it("returns zero totals and an empty map for no parties", () => {
    const index = buildPartyBalanceIndex({
      parties: [],
      invoices: [makeInvoice("i1", "ghost")],
      bills: [makeBill("b1", "ghost")],
      receipts: [makeReceipt("r1", "ghost")],
    });

    expect(index.byPartyId.size).toBe(0);
    expect(index.totalReceivable).toBe(0);
    expect(index.totalPayable).toBe(0);
  });
});
