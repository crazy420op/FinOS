// Server-safe seed builder — extracted from store.ts so that both the client
// Zustand store and the server-side /api/v1 routes can build the same demo
// snapshot. NO "use client" directive here — this module is isomorphic.

import type {
  Account,
  Bill,
  Business,
  Invoice,
  Item,
  Journal,
  JournalLine,
  Party,
  Receipt,
  StockMovement,
  Payment,
  InvoiceLine,
  BillLine,
} from "./types";
import {
  ACCOUNTS,
  BUSINESS,
  ITEMS,
  PARTIES,
  type SeedData,
} from "./seed";
import { splitTax, uid } from "./money";

let journalSeq = 1000;
let invoiceSeq = 1;
let billSeq = 1;
let receiptSeq = 1;
let paymentSeq = 1;

function nextJournalNo(): string {
  journalSeq += 1;
  return `JV-${journalSeq}`;
}
export { nextJournalNo };
function nextInvoiceNo(): string {
  invoiceSeq += 1;
  return `INV-2627-${String(invoiceSeq).padStart(4, "0")}`;
}
export { nextInvoiceNo };
function nextBillNo(): string {
  billSeq += 1;
  return `BILL-2627-${String(billSeq).padStart(4, "0")}`;
}
export { nextBillNo };
function nextReceiptNo(): string {
  receiptSeq += 1;
  return `RCT-2627-${String(receiptSeq).padStart(4, "0")}`;
}
export { nextReceiptNo };
function nextPaymentNo(): string {
  paymentSeq += 1;
  return `PMT-2627-${String(paymentSeq).padStart(4, "0")}`;
}
export { nextPaymentNo };

// Re-sync document-number counters after hydrating persisted state — prevents
// number collisions when the DB holds documents created in previous sessions.
// Walks the highest sequence found in each collection and advances the counters.
export function syncCounters(state: {
  journals: { number: string }[];
  invoices: { number: string }[];
  bills: { number: string }[];
  receipts: { number: string }[];
  payments: { number: string }[];
}): void {
  let maxJv = 1000;
  for (const j of state.journals) {
    const m = j.number.match(/^JV-(\d+)$/);
    if (m) maxJv = Math.max(maxJv, parseInt(m[1], 10));
  }
  journalSeq = Math.max(journalSeq, maxJv);

  const maxOf = (arr: { number: string }[], prefix: string): number => {
    let max = 0;
    for (const x of arr) {
      const m = x.number.match(new RegExp(`^${prefix}-(\\d+)$`));
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return max;
  };
  invoiceSeq = Math.max(invoiceSeq, maxOf(state.invoices, "INV-2627"));
  billSeq = Math.max(billSeq, maxOf(state.bills, "BILL-2627"));
  receiptSeq = Math.max(receiptSeq, maxOf(state.receipts, "RCT-2627"));
  paymentSeq = Math.max(paymentSeq, maxOf(state.payments, "PMT-2627"));
}

export function movingAverageCost(
  movements: StockMovement[],
  itemId: string,
  upToDate: string,
): { qty: number; value: number; avgRate: number } {
  // Compute running qty + value using opening + previous movements.
  // Sort by date (stable sort preserves insertion order for same-date items).
  const relevant = movements
    .filter((m) => m.itemId === itemId && m.date <= upToDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  let qty = 0;
  let value = 0;
  for (const m of relevant) {
    if (m.type === "opening") {
      qty = m.runningQty;
      value = m.runningValue;
      continue;
    }
    if (m.qty >= 0) {
      qty += m.qty;
      value += m.value;
    } else {
      const avgRate = qty > 0 ? Math.round(value / qty) : m.rate;
      const outQty = Math.abs(m.qty);
      qty -= outQty;
      value -= avgRate * outQty;
    }
  }
  return { qty, value, avgRate: qty > 0 ? Math.round(value / qty) : 0 };
}
// ---------- seed builder ----------
// We construct a coherent set of October 2026 transactions so the dashboard
// and reports show real numbers. Opening balances were set as of 1 Oct 2026.

export function buildSeed(): SeedData {
  const accounts = ACCOUNTS.map((a) => ({ ...a }));
  const parties = PARTIES.map((p) => ({ ...p }));
  const items = ITEMS.map((i) => ({ ...i }));
  const journals: Journal[] = [];
  const invoices: Invoice[] = [];
  const bills: Bill[] = [];
  const receipts: Receipt[] = [];
  const payments: Payment[] = [];
  const stockMovements: StockMovement[] = [];

  // 1. Opening balance journal + opening stock movements.
  const openingJournalLines: JournalLine[] = [];
  for (const a of accounts) {
    if (a.openingBalance === 0) continue;
    if (a.openingBalance > 0) {
      openingJournalLines.push({
        accountCode: a.code,
        debit: a.openingBalance,
        credit: 0,
      });
    } else {
      openingJournalLines.push({
        accountCode: a.code,
        debit: 0,
        credit: -a.openingBalance,
      });
    }
  }
  journals.push({
    id: "jv_opening",
    number: "JV-1001",
    date: "2026-10-01",
    source: "migration.opening",
    description: "Opening balances as of 1 October 2026",
    lines: openingJournalLines,
    postedAt: "2026-10-01T09:00:00",
  });
  journalSeq = 1001;
  invoiceSeq = 0;
  billSeq = 0;
  receiptSeq = 0;
  paymentSeq = 0;

  // Opening stock movements
  for (const item of items) {
    stockMovements.push({
      id: uid("mv"),
      itemId: item.id,
      date: "2026-10-01",
      type: "opening",
      qty: item.openingQty,
      rate: item.openingQty > 0 ? Math.round(item.openingValue / item.openingQty) : 0,
      value: item.openingValue,
      refType: "opening",
      runningQty: item.openingQty,
      runningValue: item.openingValue,
    });
  }

  // Helper to post a journal entry.
  function postJournal(args: {
    date: string;
    source: string;
    refId?: string;
    description: string;
    lines: JournalLine[];
  }) {
    const totalDr = args.lines.reduce((s, l) => s + l.debit, 0);
    const totalCr = args.lines.reduce((s, l) => s + l.credit, 0);
    if (totalDr !== totalCr) {
      // balance with round-off
      const diff = totalDr - totalCr;
      if (diff > 0) {
        args.lines.push({ accountCode: "5400", debit: 0, credit: diff });
      } else {
        args.lines.push({ accountCode: "5400", debit: -diff, credit: 0 });
      }
    }
    journals.push({
      id: uid("jv"),
      number: nextJournalNo(),
      date: args.date,
      source: args.source,
      refId: args.refId,
      description: args.description,
      lines: args.lines,
      postedAt: args.date + "T10:00:00",
    });
  }

  // Helper to compute + post an invoice (sales).
  function postSale(args: {
    partyId: string;
    date: string;
    lines: { itemId: string; qty: number; rate: number }[];
    notes?: string;
  }): Invoice {
    const party = parties.find((p) => p.id === args.partyId)!;
    const interState = party.placeOfSupply.slice(0, 2) !== BUSINESS.placeOfSupply.slice(0, 2);
    const invLines: InvoiceLine[] = args.lines.map((l) => {
      const item = items.find((i) => i.id === l.itemId)!;
      const taxable = Math.round(l.qty * l.rate);
      const tax = splitTax(taxable, item.taxRate, interState);
      return {
        itemId: l.itemId,
        description: item.name,
        hsn: item.hsn,
        qty: l.qty,
        rate: l.rate,
        taxRate: item.taxRate,
        taxable,
        cgst: tax.cgst,
        sgst: tax.sgst,
        igst: tax.igst,
        total: taxable + tax.total,
      };
    });
    const taxable = invLines.reduce((s, l) => s + l.taxable, 0);
    const cgst = invLines.reduce((s, l) => s + l.cgst, 0);
    const sgst = invLines.reduce((s, l) => s + l.sgst, 0);
    const igst = invLines.reduce((s, l) => s + l.igst, 0);
    const total = taxable + cgst + sgst + igst;

    // Compute COGS and stock movements together so they're guaranteed consistent.
    // Each line's COGS = the value reduction recorded on its stock movement.
    let cogs = 0;
    const pendingMovements: StockMovement[] = [];
    for (const l of invLines) {
      const item = items.find((i) => i.id === l.itemId)!;
      const allMovements = [...stockMovements, ...pendingMovements];
      const cost = movingAverageCost(allMovements, item.id, args.date);
      const outQty = l.qty;
      const newValue = cost.avgRate * outQty;
      cogs += newValue;
      const runningQty = cost.qty - outQty;
      const runningValue = cost.value - newValue;
      pendingMovements.push({
        id: uid("mv"),
        itemId: item.id,
        date: args.date,
        type: "sale",
        qty: -outQty,
        rate: cost.avgRate,
        value: newValue,
        refType: "invoice",
        refId: undefined,
        runningQty,
        runningValue,
      });
    }

    const invoice: Invoice = {
      id: uid("inv"),
      number: nextInvoiceNo(),
      partyId: args.partyId,
      partySnapshot: {
        name: party.name,
        gstin: party.gstin,
        placeOfSupply: party.placeOfSupply,
      },
      date: args.date,
      status: "posted",
      lines: invLines,
      taxable,
      cgst,
      sgst,
      igst,
      total,
      allocated: 0,
      cogs,
      isInterState: interState,
      createdAt: args.date + "T10:00:00",
      notes: args.notes,
    };
    invoices.push(invoice);

    // Update pending movements with the invoice ref id.
    for (const m of pendingMovements) {
      m.refId = invoice.id;
      stockMovements.push(m);
    }

    // Sales journal: Dr Receivables total, Cr Sales taxable, Cr Output Tax.
    const lines: JournalLine[] = [
      { accountCode: "1300", debit: total, credit: 0, partyId: args.partyId, refType: "invoice", refId: invoice.id },
      { accountCode: "4000", debit: 0, credit: taxable },
    ];
    if (cgst > 0) lines.push({ accountCode: "2200", debit: 0, credit: cgst });
    if (sgst > 0) lines.push({ accountCode: "2201", debit: 0, credit: sgst });
    if (igst > 0) lines.push({ accountCode: "2202", debit: 0, credit: igst });
    postJournal({
      date: args.date,
      source: "sales.post",
      refId: invoice.id,
      description: `Sale ${invoice.number} to ${party.name}`,
      lines,
    });

    // COGS journal: Dr COGS, Cr Inventory. cogs === sum of stock movement value reductions.
    if (cogs > 0) {
      postJournal({
        date: args.date,
        source: "sales.cogs",
        refId: invoice.id,
        description: `COGS for ${invoice.number}`,
        lines: [
          { accountCode: "5000", debit: cogs, credit: 0 },
          { accountCode: "1400", debit: 0, credit: cogs },
        ],
      });
    }

    return invoice;
  }

  // Helper to post a purchase bill.
  function postPurchase(args: {
    partyId: string;
    date: string;
    lines: { itemId: string; qty: number; rate: number }[];
  }): Bill {
    const party = parties.find((p) => p.id === args.partyId)!;
    const interState = party.placeOfSupply.slice(0, 2) !== BUSINESS.placeOfSupply.slice(0, 2);
    const billLines: BillLine[] = args.lines.map((l) => {
      const item = items.find((i) => i.id === l.itemId)!;
      const taxable = Math.round(l.qty * l.rate);
      const tax = splitTax(taxable, item.taxRate, interState);
      return {
        itemId: l.itemId,
        description: item.name,
        hsn: item.hsn,
        qty: l.qty,
        rate: l.rate,
        taxRate: item.taxRate,
        taxable,
        cgst: tax.cgst,
        sgst: tax.sgst,
        igst: tax.igst,
        total: taxable + tax.total,
      };
    });
    const taxable = billLines.reduce((s, l) => s + l.taxable, 0);
    const cgst = billLines.reduce((s, l) => s + l.cgst, 0);
    const sgst = billLines.reduce((s, l) => s + l.sgst, 0);
    const igst = billLines.reduce((s, l) => s + l.igst, 0);
    const total = taxable + cgst + sgst + igst;

    const bill: Bill = {
      id: uid("bill"),
      number: nextBillNo(),
      partyId: args.partyId,
      partySnapshot: {
        name: party.name,
        gstin: party.gstin,
        placeOfSupply: party.placeOfSupply,
      },
      date: args.date,
      status: "posted",
      lines: billLines,
      taxable,
      cgst,
      sgst,
      igst,
      total,
      allocated: 0,
      createdAt: args.date + "T10:00:00",
    };
    bills.push(bill);

    // Purchase journal: Dr Inventory taxable, Dr Input Tax, Cr Payables total.
    const lines: JournalLine[] = [
      { accountCode: "1400", debit: taxable, credit: 0 },
    ];
    if (cgst > 0) lines.push({ accountCode: "1500", debit: cgst, credit: 0 });
    if (sgst > 0) lines.push({ accountCode: "1501", debit: sgst, credit: 0 });
    if (igst > 0) lines.push({ accountCode: "1502", debit: igst, credit: 0 });
    lines.push({ accountCode: "2100", debit: 0, credit: total, partyId: args.partyId, refType: "bill", refId: bill.id });
    postJournal({
      date: args.date,
      source: "purchase.post",
      refId: bill.id,
      description: `Purchase ${bill.number} from ${party.name}`,
      lines,
    });

    // Stock movements for each line.
    const pendingPurchaseMovements: StockMovement[] = [];
    for (const l of billLines) {
      const item = items.find((i) => i.id === l.itemId)!;
      const inQty = l.qty;
      const newValue = l.taxable; // actual cost line for this line
      const allMovements = [...stockMovements, ...pendingPurchaseMovements];
      const cost = movingAverageCost(allMovements, item.id, args.date);
      const runningQty = cost.qty + inQty;
      const runningValue = cost.value + newValue;
      pendingPurchaseMovements.push({
        id: uid("mv"),
        itemId: item.id,
        date: args.date,
        type: "purchase",
        qty: inQty,
        rate: l.rate,
        value: newValue,
        refType: "bill",
        refId: bill.id,
        runningQty,
        runningValue,
      });
    }
    for (const m of pendingPurchaseMovements) {
      stockMovements.push(m);
    }

    return bill;
  }

  // Helper to record a verified receipt and allocate to invoices.
  function recordReceipt(args: {
    partyId: string;
    invoiceIds: string[];
    date: string;
    amount: number;
    method: Receipt["method"];
    providerRef?: string;
    fee?: number;
    feeTax?: number;
  }): Receipt {
    const receipt: Receipt = {
      id: uid("rct"),
      number: nextReceiptNo(),
      partyId: args.partyId,
      invoiceIds: args.invoiceIds,
      date: args.date,
      amount: args.amount,
      method: args.method,
      providerRef: args.providerRef,
      status: "verified",
      fee: args.fee ?? 0,
      feeTax: args.feeTax ?? 0,
      allocated: args.amount,
      createdAt: args.date + "T11:00:00",
    };
    receipts.push(receipt);

    // Allocate to invoices
    let remaining = args.amount;
    for (const invId of args.invoiceIds) {
      const inv = invoices.find((i) => i.id === invId);
      if (!inv) continue;
      const due = inv.total - inv.allocated;
      const applied = Math.min(due, remaining);
      inv.allocated += applied;
      remaining -= applied;
      if (remaining <= 0) break;
    }

    // Journal: Dr Bank (net) + Dr Fees + Dr feeTax-InputTax, Cr Receivables (gross)
    const net = args.amount - (args.fee ?? 0) - (args.feeTax ?? 0);
    const lines: JournalLine[] = [];
    if (args.method === "cash") {
      lines.push({ accountCode: "1000", debit: net, credit: 0 });
    } else {
      lines.push({ accountCode: "1100", debit: net, credit: 0 });
    }
    if (args.fee && args.fee > 0) lines.push({ accountCode: "5100", debit: args.fee, credit: 0 });
    if (args.feeTax && args.feeTax > 0) lines.push({ accountCode: "1500", debit: args.feeTax, credit: 0 });
    lines.push({
      accountCode: "1300",
      debit: 0,
      credit: args.amount,
      partyId: args.partyId,
      refType: "receipt",
      refId: receipt.id,
    });
    postJournal({
      date: args.date,
      source: "payments.receipt",
      refId: receipt.id,
      description: `Receipt ${receipt.number} from ${parties.find((p) => p.id === args.partyId)?.name}`,
      lines,
    });

    return receipt;
  }

  // Helper to record supplier payment.
  function recordPayment(args: {
    partyId: string;
    billIds: string[];
    date: string;
    amount: number;
    method: Payment["method"];
  }): Payment {
    const payment: Payment = {
      id: uid("pmt"),
      number: nextPaymentNo(),
      partyId: args.partyId,
      billIds: args.billIds,
      date: args.date,
      amount: args.amount,
      method: args.method,
      status: "verified",
      allocated: args.amount,
      createdAt: args.date + "T11:00:00",
    };
    payments.push(payment);

    let remaining = args.amount;
    for (const bId of args.billIds) {
      const bill = bills.find((b) => b.id === bId);
      if (!bill) continue;
      const due = bill.total - bill.allocated;
      const applied = Math.min(due, remaining);
      bill.allocated += applied;
      remaining -= applied;
      if (remaining <= 0) break;
    }

    const lines: JournalLine[] = [
      {
        accountCode: "2100",
        debit: args.amount,
        credit: 0,
        partyId: args.partyId,
        refType: "payment",
        refId: payment.id,
      },
    ];
    if (args.method === "cash") {
      lines.push({ accountCode: "1000", debit: 0, credit: args.amount });
    } else {
      lines.push({ accountCode: "1100", debit: 0, credit: args.amount });
    }
    postJournal({
      date: args.date,
      source: "payments.payout",
      refId: payment.id,
      description: `Payment ${payment.number} to ${parties.find((p) => p.id === args.partyId)?.name}`,
      lines,
    });

    return payment;
  }

  // ===== October 2026 transactions (in date order) =====

  // Oct 3: Sale to Mahalaxmi
  postSale({
    partyId: "p_mahalaxmi_stores",
    date: "2026-10-03",
    lines: [
      { itemId: "i_atta_5kg", qty: 80, rate: 285_00 },
      { itemId: "i_oil_15l", qty: 25, rate: 1_980_00 },
    ],
  });
  // Oct 4: Purchase from Shree
  postPurchase({
    partyId: "p_shree_supplier",
    date: "2026-10-04",
    lines: [
      { itemId: "i_atta_5kg", qty: 200, rate: 245_00 },
      { itemId: "i_rice_25kg", qty: 80, rate: 1_280_00 },
    ],
  });
  // Oct 6: Sale to Sai
  postSale({
    partyId: "p_sai_distributors",
    date: "2026-10-06",
    lines: [
      { itemId: "i_rice_25kg", qty: 60, rate: 1_450_00 },
      { itemId: "i_sugar_50kg", qty: 40, rate: 2_350_00 },
    ],
  });
  // Oct 8: Purchase from Global
  postPurchase({
    partyId: "p_global_imports",
    date: "2026-10-08",
    lines: [
      { itemId: "i_oil_15l", qty: 100, rate: 1_750_00 },
      { itemId: "i_sugar_50kg", qty: 60, rate: 2_180_00 },
    ],
  });
  // Oct 9: Sale to Krishna
  postSale({
    partyId: "p_krishna_kirana",
    date: "2026-10-09",
    lines: [
      { itemId: "i_atta_5kg", qty: 120, rate: 290_00 },
      { itemId: "i_tea_5kg", qty: 50, rate: 980_00 },
    ],
  });
  // Oct 12: Sale to Bharat
  postSale({
    partyId: "p_bharat_wholesale",
    date: "2026-10-12",
    lines: [
      { itemId: "i_biscuit_box", qty: 100, rate: 540_00 },
      { itemId: "i_soap_box", qty: 30, rate: 1_290_00 },
    ],
  });
  // Oct 14: Purchase from Shree
  postPurchase({
    partyId: "p_shree_supplier",
    date: "2026-10-14",
    lines: [
      { itemId: "i_tea_5kg", qty: 150, rate: 820_00 },
      { itemId: "i_biscuit_box", qty: 200, rate: 425_00 },
    ],
  });
  // Oct 15: Sale to Mahalaxmi
  postSale({
    partyId: "p_mahalaxmi_stores",
    date: "2026-10-15",
    lines: [
      { itemId: "i_detergent_5kg", qty: 80, rate: 720_00 },
      { itemId: "i_shampoo_box", qty: 25, rate: 880_00 },
    ],
  });
  // Oct 18: Sale to Sai
  postSale({
    partyId: "p_sai_distributors",
    date: "2026-10-18",
    lines: [
      { itemId: "i_oil_15l", qty: 40, rate: 1_980_00 },
      { itemId: "i_rice_25kg", qty: 30, rate: 1_460_00 },
    ],
  });
  // Oct 20: Purchase from Global
  postPurchase({
    partyId: "p_global_imports",
    date: "2026-10-20",
    lines: [
      { itemId: "i_soap_box", qty: 80, rate: 1_080_00 },
      { itemId: "i_detergent_5kg", qty: 120, rate: 590_00 },
    ],
  });
  // Oct 22: Sale to Krishna
  postSale({
    partyId: "p_krishna_kirana",
    date: "2026-10-22",
    lines: [
      { itemId: "i_tea_5kg", qty: 60, rate: 985_00 },
      { itemId: "i_sugar_50kg", qty: 25, rate: 2_350_00 },
    ],
  });
  // Oct 25: Purchase from Shree
  postPurchase({
    partyId: "p_shree_supplier",
    date: "2026-10-25",
    lines: [
      { itemId: "i_shampoo_box", qty: 100, rate: 720_00 },
    ],
  });
  // Oct 26: Sale to Bharat
  postSale({
    partyId: "p_bharat_wholesale",
    date: "2026-10-26",
    lines: [
      { itemId: "i_biscuit_box", qty: 80, rate: 540_00 },
      { itemId: "i_soap_box", qty: 40, rate: 1_290_00 },
    ],
  });
  // Oct 29: Sale to Mahalaxmi
  postSale({
    partyId: "p_mahalaxmi_stores",
    date: "2026-10-29",
    lines: [
      { itemId: "i_atta_5kg", qty: 60, rate: 285_00 },
      { itemId: "i_detergent_5kg", qty: 50, rate: 720_00 },
    ],
  });

  // Receipts (collections) — some with provider fees
  // Mahalaxmi pays invoice 1 + 5 partially
  const inv1 = invoices[0];
  const inv5 = invoices[4];
  recordReceipt({
    partyId: "p_mahalaxmi_stores",
    invoiceIds: [inv1.id, inv5.id],
    date: "2026-10-20",
    amount: 40_000_00,
    method: "upi",
    providerRef: "pay_NP7q2xY9",
    fee: 600_00,
    feeTax: 108_00,
  });
  // Sai pays invoice 2 in full
  recordReceipt({
    partyId: "p_sai_distributors",
    invoiceIds: [invoices[1].id],
    date: "2026-10-25",
    amount: invoices[1].total,
    method: "rtgs",
    providerRef: "UTR123456789",
  });
  // Bharat pays invoice 4 (UPI)
  recordReceipt({
    partyId: "p_bharat_wholesale",
    invoiceIds: [invoices[3].id],
    date: "2026-10-27",
    amount: invoices[3].total,
    method: "upi",
    providerRef: "pay_QR8m3kL2",
    fee: 480_00,
    feeTax: 86_00,
  });
  // Krishna pays invoice 3 in cash
  recordReceipt({
    partyId: "p_krishna_kirana",
    invoiceIds: [invoices[2].id],
    date: "2026-10-28",
    amount: invoices[2].total,
    method: "rtgs",
    providerRef: "UTR987654321",
  });

  // Supplier payments
  const bill1 = bills[0];
  recordPayment({
    partyId: "p_shree_supplier",
    billIds: [bill1.id],
    date: "2026-10-18",
    amount: bill1.total,
    method: "rtgs",
  });
  const bill2 = bills[1];
  recordPayment({
    partyId: "p_global_imports",
    billIds: [bill2.id],
    date: "2026-10-30",
    amount: bill2.total,
    method: "rtgs",
  });

  // Operating expenses — rent and salary for October
  postJournal({
    date: "2026-10-31",
    source: "expense.rent",
    description: "Shop rent for October 2026",
    lines: [
      { accountCode: "5200", debit: 45_000_00, credit: 0 },
      { accountCode: "1100", debit: 0, credit: 45_000_00 },
    ],
  });
  postJournal({
    date: "2026-10-31",
    source: "expense.salary",
    description: "Staff salary for October 2026",
    lines: [
      { accountCode: "5300", debit: 85_000_00, credit: 0 },
      { accountCode: "1100", debit: 0, credit: 85_000_00 },
    ],
  });

  return {
    business: BUSINESS,
    accounts,
    parties,
    items,
    invoices,
    bills,
    receipts,
    payments,
    journals,
    stockMovements,
  };
}
