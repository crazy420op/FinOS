"use client";

import { create } from "zustand";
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
  ModuleKey,
  PurchaseReturnRecord,
  SupplierAdjustmentRecord,
} from "./types";
import {
  ACCOUNTS,
  BUSINESS,
  ITEMS,
  PARTIES,
  type SeedData,
} from "./seed";
import { splitTax, uid } from "./money";
// buildSeed + movingAverageCost live in seedBuilder.ts (server-safe, no "use client")
// so /api/v1 routes can build the same snapshot the UI uses.
import {
  buildSeed,
  movingAverageCost,
  nextJournalNo,
  nextInvoiceNo,
  nextBillNo,
  nextReceiptNo,
  nextPaymentNo,
  syncCounters,
} from "./seedBuilder";
export { buildSeed, movingAverageCost };

// Shape of the persisted payload returned by GET /api/v1/state. Same fields
// as the store's data slices (UI state like activeModule is not persisted).
export interface PersistedPayload {
  business: Business;
  accounts: Account[];
  parties: Party[];
  items: Item[];
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  payments: Payment[];
  journals: Journal[];
  stockMovements: StockMovement[];
  purchaseReturns?: PurchaseReturnRecord[];
  supplierAdjustments?: SupplierAdjustmentRecord[];
  appState?: {
    partner?: Partial<PartnerState>;
    costCenters?: CostCenter[];
    budgets?: Budget[];
    periodLocks?: Record<string, PeriodLockState>;
    invoiceTemplate?: Partial<InvoiceTemplate>;
    customFields?: CustomField[];
    settings?: Partial<SettingsState>;
  };
}


// ---------- store interface ----------

// Partner portal slice — backs the CA / partner header card. Intentionally
// minimal: tier + commission rate drive revenue share displays, `code` is the
// referral code clients sign up under, `joinedAt` feeds the tenure badge.
interface PartnerState {
  code: string;
  tier: "Associate" | "Partner" | "Principal";
  commissionRatePct: number;
  joinedAt: string; // YYYY-MM-DD
}

// Cost centers — segment reporting for a single chart of accounts.
// Each JournalLine optionally carries a costCenterId so the same ledger can
// be sliced by branch / division / project without duplicating entries.
interface CostCenter {
  id: string;
  code: string;
  name: string;
  parentId?: string;
  active: boolean;
}

// Budgets — monthly plan per account (optionally per cost center).
// "actual vs budget" reports join on (accountCode, period, costCenterId).
interface Budget {
  id: string;
  accountCode: string;
  period: string; // YYYY-MM
  costCenterId?: string;
  amount: number; // paise — sign matches account nature (debit-positive)
}

// Period lock — once locked, journals in that month can't be edited or
// reversed without an explicit unlock. Mirrors Tally's "Lock Dates" feature
// and is the foundation of audit-trail integrity for CAs.
interface PeriodLockState {
  locked: boolean;
  lockedAt?: string;
  lockedBy?: string;
  reason?: string;
}

// ---------- settings slices ----------
// Co-located with the store (not in types.ts) for cohesion — these are
// presentation/configuration concerns owned by the settings module.

export interface InvoiceTemplate {
  accentColor: string;
  font: "Inter" | "Roboto" | "System";
  showLogo: boolean;
  showQR: boolean;
  showPaymentTerms: boolean;
  defaultPaymentTermsDays: number;
}

export type CustomFieldEntity = "party" | "item" | "invoice";
export type CustomFieldType = "text" | "number" | "date" | "select";

export interface CustomField {
  id: string;
  label: string;
  entity: CustomFieldEntity;
  type: CustomFieldType;
  required: boolean;
  options: string[]; // populated when type === "select"
}

export type ThemeMode = "light" | "dark" | "system";

export interface SettingsState {
  language: "en" | "hi" | "ta" | "mr";
  dateFormat: "DD/MM/YYYY" | "YYYY-MM-DD" | "DD-MMM-YYYY";
  numberFormat: "indian" | "international";
  keyboardShortcuts: boolean;
  commandPalette: boolean;
  theme: ThemeMode;
  einvoiceThreshold: number; // paise — money is integer paise per build plan §4
  autoCancelDraftDays: number;
  gstr1ReminderDay: number; // 1-31
  tallyAutoExport: boolean;
  sessionTimeoutMins: number;
  require2FA: boolean;
}

interface AppState {
  business: Business;
  accounts: Account[];
  parties: Party[];
  items: Item[];
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  payments: Payment[];
  journals: Journal[];
  stockMovements: StockMovement[];
  purchaseReturns: PurchaseReturnRecord[];
  supplierAdjustments: SupplierAdjustmentRecord[];
  activeModule: ModuleKey;
  selectedPeriod: string; // YYYY-MM
  triggers: {
    newInvoice: number;
    newBill: number;
    newReceipt: number;
    newPayment: number;
    newParty: number;
    newItem: number;
    newJournal: number;
  };
  partner: PartnerState;
  // Deeper accounting: cost centers, budgets, period locks, journal reversal.
  costCenters: CostCenter[];
  budgets: Budget[];
  periodLocks: Record<string, PeriodLockState>; // key: YYYY-MM
  // settings slices
  invoiceTemplate: InvoiceTemplate;
  customFields: CustomField[];
  settings: SettingsState;
  // actions
  setModule: (m: ModuleKey) => void;
  setPeriod: (p: string) => void;
  bumpTrigger: (key: "newInvoice" | "newBill" | "newReceipt" | "newPayment" | "newParty" | "newItem" | "newJournal") => void;
  // Deeper accounting actions
  postManualJournal: (input: {
    date: string;
    description: string;
    lines: { accountCode: string; debit: number; credit: number; costCenterId?: string }[];
  }) => Journal;
  reverseJournal: (journalId: string, reason: string) => Journal | null;
  lockPeriod: (period: string, reason: string, lockedBy: string) => void;
  unlockPeriod: (period: string) => void;
  addCostCenter: (input: Omit<CostCenter, "id">) => void;
  updateCostCenter: (id: string, partial: Partial<CostCenter>) => void;
  setBudget: (input: Omit<Budget, "id">) => void;
  updatePartner: (partial: Partial<PartnerState>) => void;
  updateBusiness: (partial: Partial<Business>) => void;
  updateInvoiceTemplate: (partial: Partial<InvoiceTemplate>) => void;
  addCustomField: (field: Omit<CustomField, "id">) => void;
  updateCustomField: (id: string, partial: Partial<CustomField>) => void;
  removeCustomField: (id: string) => void;
  updateSettings: (partial: Partial<SettingsState>) => void;
  postInvoice: (input: {
    partyId: string;
    date: string;
    lines: { itemId: string; qty: number; rate: number }[];
    notes?: string;
  }) => Invoice;
  postBill: (input: {
    partyId: string;
    date: string;
    lines: { itemId: string; qty: number; rate: number }[];
  }) => Bill;
  recordReceipt: (input: {
    partyId: string;
    invoiceIds: string[];
    date: string;
    amount: number;
    method: Receipt["method"];
    providerRef?: string;
  }) => Receipt;
  recordPayment: (input: {
    partyId: string;
    billIds: string[];
    date: string;
    amount: number;
    method: Payment["method"];
  }) => Payment;
  // Persistence: replace the whole data layer from a server snapshot and
  // re-sync document-number counters so future postings don't collide.
  replaceState: (payload: PersistedPayload) => void;
  // E-invoice: attach IRN artifacts to a posted invoice.
  attachIrn: (invoiceId: string, irn: { irn: string; ackNo: number; ackDt: string }) => void;
  // UPI verification: mark a pending receipt verified with provider ref.
  verifyReceipt: (receiptId: string, providerRef: string) => void;
}


// ---------- store ----------

const seed = buildSeed();

export const useStore = create<AppState>((set, get) => ({
  business: { ...seed.business, name: "Workspace", legalName: "Workspace" },
  accounts: [],
  parties: [],
  items: [],
  invoices: [],
  bills: [],
  receipts: [],
  payments: [],
  journals: [],
  stockMovements: [],
  purchaseReturns: [],
  supplierAdjustments: [],
  activeModule: "dashboard",
  selectedPeriod: new Date().toISOString().slice(0, 7),
  // Global command-trigger counters — when bumped, modules that subscribe
  // open their respective dialogs (New Invoice, New Receipt, etc.). This
  // lets the command palette trigger module-level dialogs without prop-drilling.
  triggers: {
    newInvoice: 0,
    newBill: 0,
    newReceipt: 0,
    newPayment: 0,
    newParty: 0,
    newItem: 0,
    newJournal: 0,
  },
  partner: {
    code: "CA-RAHUL-2026",
    tier: "Partner",
    commissionRatePct: 20,
    joinedAt: "2024-04-01",
  },
  costCenters: [
    { id: "cc_pune", code: "PUN", name: "Pune HO", active: true },
    { id: "cc_mumbai", code: "MUM", name: "Mumbai Branch", active: true },
    { id: "cc_online", code: "ONL", name: "Online / D2C", active: true },
  ],
  budgets: [
    // October 2026 budgets — modest plan vs actual demo
    { id: "bg_4000_oct", accountCode: "4000", period: "2026-10", amount: 50_00_000_00 }, // ₹5,00,000 sales target
    { id: "bg_5000_oct", accountCode: "5000", period: "2026-10", amount: 35_00_000_00 }, // ₹3,50,000 purchases
    { id: "bg_6100_oct", accountCode: "6100", period: "2026-10", amount: 80_000_00 },    // ₹80,000 salaries
    { id: "bg_6200_oct", accountCode: "6200", period: "2026-10", amount: 25_000_00 },    // ₹25,000 rent
    { id: "bg_6300_oct", accountCode: "6300", period: "2026-10", amount: 15_000_00 },    // ₹15,000 utilities
  ],
  periodLocks: {
    // Prior months are locked (audit-trail integrity)
    "2026-09": { locked: true, lockedAt: "2026-10-12T10:00:00", lockedBy: "Rahul Anand", reason: "September books closed" },
    "2026-08": { locked: true, lockedAt: "2026-09-14T10:00:00", lockedBy: "Rahul Anand", reason: "August books closed" },
  },
  invoiceTemplate: {
    accentColor: "#0d9488",
    font: "Inter",
    showLogo: true,
    showQR: true,
    showPaymentTerms: true,
    defaultPaymentTermsDays: 30,
  },
  customFields: [],
  settings: {
    language: "en",
    dateFormat: "DD/MM/YYYY",
    numberFormat: "indian",
    keyboardShortcuts: true,
    commandPalette: true,
    theme: "system",
    einvoiceThreshold: 50_000_000, // ₹5,00,000 in paise
    autoCancelDraftDays: 7,
    gstr1ReminderDay: 11,
    tallyAutoExport: false,
    sessionTimeoutMins: 30,
    require2FA: false,
  },

  setModule: (m) => set({ activeModule: m }),
  setPeriod: (p) => set({ selectedPeriod: p }),
  bumpTrigger: (key) => set((s) => ({ triggers: { ...s.triggers, [key]: s.triggers[key] + 1 } })),

  // ----- Deeper accounting: manual journals, reversal, locks, cost centers, budgets -----
  postManualJournal: (input) => {
    // Refuse if period is locked
    const period = input.date.slice(0, 7);
    const lock = get().periodLocks[period];
    if (lock?.locked) {
      throw new Error(`Period ${period} is locked. Unlock it first to post adjustments.`);
    }
    const totalDr = input.lines.reduce((s, l) => s + l.debit, 0);
    const totalCr = input.lines.reduce((s, l) => s + l.credit, 0);
    if (totalDr !== totalCr) {
      throw new Error(`Journal not balanced: debit ${totalDr} ≠ credit ${totalCr}`);
    }
    const jv: Journal = {
      id: uid("jv"),
      number: `JV-${nextJournalNo()}`,
      date: input.date,
      source: "manual.journal",
      description: input.description,
      lines: input.lines.map((l) => ({
        accountCode: l.accountCode,
        debit: l.debit,
        credit: l.credit,
        costCenterId: l.costCenterId,
        refType: "manual",
      })),
      postedAt: new Date().toISOString(),
    };
    set((s) => ({ journals: [...s.journals, jv] }));
    return jv;
  },

  reverseJournal: (journalId, reason) => {
    const orig = get().journals.find((j) => j.id === journalId);
    if (!orig) return null;
    if (orig.reversalOf) return null; // can't reverse a reversal
    const period = orig.date.slice(0, 7);
    const lock = get().periodLocks[period];
    if (lock?.locked) {
      throw new Error(`Period ${period} is locked. Cannot reverse journal ${orig.number}.`);
    }
    // Mark original as reversed (we add a flag via source; lines stay immutable)
    // Then post a mirror journal with debits/credits swapped.
    const reversed: Journal = {
      id: uid("jv"),
      number: `JV-${nextJournalNo()}`,
      date: new Date().toISOString().slice(0, 10),
      source: "manual.reversal",
      reversalOf: orig.id,
      description: `REVERSAL of ${orig.number}: ${reason}`,
      lines: orig.lines.map((l) => ({
        accountCode: l.accountCode,
        debit: l.credit, // swap
        credit: l.debit,
        partyId: l.partyId,
        refType: "manual",
        costCenterId: l.costCenterId,
      })),
      postedAt: new Date().toISOString(),
    };
    set((s) => ({ journals: [...s.journals, reversed] }));
    return reversed;
  },

  lockPeriod: (period, reason, lockedBy) =>
    set((s) => ({
      periodLocks: {
        ...s.periodLocks,
        [period]: {
          locked: true,
          lockedAt: new Date().toISOString(),
          lockedBy,
          reason,
        },
      },
    })),

  unlockPeriod: (period) =>
    set((s) => {
      const next = { ...s.periodLocks };
      delete next[period];
      return { periodLocks: next };
    }),

  addCostCenter: (input) =>
    set((s) => ({
      costCenters: [...s.costCenters, { ...input, id: uid("cc") }],
    })),

  updateCostCenter: (id, partial) =>
    set((s) => ({
      costCenters: s.costCenters.map((cc) => (cc.id === id ? { ...cc, ...partial } : cc)),
    })),

  setBudget: (input) =>
    set((s) => {
      // Upsert by (accountCode, period, costCenterId?)
      const idx = s.budgets.findIndex(
        (b) =>
          b.accountCode === input.accountCode &&
          b.period === input.period &&
          b.costCenterId === input.costCenterId,
      );
      if (idx >= 0) {
        const next = [...s.budgets];
        next[idx] = { ...next[idx], amount: input.amount };
        return { budgets: next };
      }
      return { budgets: [...s.budgets, { ...input, id: uid("bg") }] };
    }),

  updatePartner: (partial) => set((s) => ({ partner: { ...s.partner, ...partial } })),

  updateBusiness: (partial) =>
    set((s) => ({ business: { ...s.business, ...partial } })),

  updateInvoiceTemplate: (partial) =>
    set((s) => ({ invoiceTemplate: { ...s.invoiceTemplate, ...partial } })),

  addCustomField: (field) =>
    set((s) => ({
      customFields: [...s.customFields, { ...field, id: uid("cf") }],
    })),

  updateCustomField: (id, partial) =>
    set((s) => ({
      customFields: s.customFields.map((f) =>
        f.id === id ? { ...f, ...partial } : f,
      ),
    })),

  removeCustomField: (id) =>
    set((s) => ({
      customFields: s.customFields.filter((f) => f.id !== id),
    })),

  updateSettings: (partial) =>
    set((s) => ({ settings: { ...s.settings, ...partial } })),

  postInvoice: (input) => {
    const state = get();
    const party = state.parties.find((p) => p.id === input.partyId)!;
    const interState = party.placeOfSupply.slice(0, 2) !== BUSINESS.placeOfSupply.slice(0, 2);
    const invLines: InvoiceLine[] = input.lines.map((l) => {
      const item = state.items.find((i) => i.id === l.itemId)!;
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

    let cogs = 0;
    const newStockMovements: StockMovement[] = [];
    for (const l of input.lines) {
      const item = state.items.find((i) => i.id === l.itemId)!;
      const allMovements = [...state.stockMovements, ...newStockMovements];
      const cost = movingAverageCost(allMovements, item.id, input.date);
      const newValue = cost.avgRate * l.qty;
      cogs += newValue;
      const runningQty = cost.qty - l.qty;
      const runningValue = cost.value - newValue;
      newStockMovements.push({
        id: uid("mv"),
        itemId: item.id,
        date: input.date,
        type: "sale",
        qty: -l.qty,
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
      partyId: input.partyId,
      partySnapshot: {
        name: party.name,
        gstin: party.gstin,
        placeOfSupply: party.placeOfSupply,
      },
      date: input.date,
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
      createdAt: new Date().toISOString(),
      notes: input.notes,
    };

    const journalLines: JournalLine[] = [
      { accountCode: "1300", debit: total, credit: 0, partyId: input.partyId, refType: "invoice", refId: invoice.id },
      { accountCode: "4000", debit: 0, credit: taxable },
    ];
    if (cgst > 0) journalLines.push({ accountCode: "2200", debit: 0, credit: cgst });
    if (sgst > 0) journalLines.push({ accountCode: "2201", debit: 0, credit: sgst });
    if (igst > 0) journalLines.push({ accountCode: "2202", debit: 0, credit: igst });

    const journal: Journal = {
      id: uid("jv"),
      number: nextJournalNo(),
      date: input.date,
      source: "sales.post",
      refId: invoice.id,
      description: `Sale ${invoice.number} to ${party.name}`,
      lines: journalLines,
      postedAt: new Date().toISOString(),
    };

    const cogsJournal: Journal = {
      id: uid("jv"),
      number: nextJournalNo(),
      date: input.date,
      source: "sales.cogs",
      refId: invoice.id,
      description: `COGS for ${invoice.number}`,
      lines: [
        { accountCode: "5000", debit: cogs, credit: 0 },
        { accountCode: "1400", debit: 0, credit: cogs },
      ],
      postedAt: new Date().toISOString(),
    };

    // Set the invoice ref id on the stock movements.
    for (const m of newStockMovements) {
      m.refId = invoice.id;
    }

    set({
      invoices: [...state.invoices, invoice],
      journals: [...state.journals, journal, cogsJournal],
      stockMovements: [...state.stockMovements, ...newStockMovements],
    });

    return invoice;
  },

  postBill: (input) => {
    const state = get();
    const party = state.parties.find((p) => p.id === input.partyId)!;
    const interState = party.placeOfSupply.slice(0, 2) !== BUSINESS.placeOfSupply.slice(0, 2);
    const billLines: BillLine[] = input.lines.map((l) => {
      const item = state.items.find((i) => i.id === l.itemId)!;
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
      partyId: input.partyId,
      partySnapshot: {
        name: party.name,
        gstin: party.gstin,
        placeOfSupply: party.placeOfSupply,
      },
      date: input.date,
      status: "posted",
      lines: billLines,
      taxable,
      cgst,
      sgst,
      igst,
      total,
      allocated: 0,
      createdAt: new Date().toISOString(),
    };

    const journalLines: JournalLine[] = [
      { accountCode: "1400", debit: taxable, credit: 0 },
    ];
    if (cgst > 0) journalLines.push({ accountCode: "1500", debit: cgst, credit: 0 });
    if (sgst > 0) journalLines.push({ accountCode: "1501", debit: sgst, credit: 0 });
    if (igst > 0) journalLines.push({ accountCode: "1502", debit: igst, credit: 0 });
    journalLines.push({ accountCode: "2100", debit: 0, credit: total, partyId: input.partyId, refType: "bill", refId: bill.id });

    const journal: Journal = {
      id: uid("jv"),
      number: nextJournalNo(),
      date: input.date,
      source: "purchase.post",
      refId: bill.id,
      description: `Purchase ${bill.number} from ${party.name}`,
      lines: journalLines,
      postedAt: new Date().toISOString(),
    };

    const newStockMovements: StockMovement[] = [];
    for (const l of billLines) {
      const item = state.items.find((i) => i.id === l.itemId)!;
      const allMovements = [...state.stockMovements, ...newStockMovements];
      const cost = movingAverageCost(allMovements, item.id, input.date);
      const runningQty = cost.qty + l.qty;
      const runningValue = cost.value + l.taxable;
      newStockMovements.push({
        id: uid("mv"),
        itemId: item.id,
        date: input.date,
        type: "purchase",
        qty: l.qty,
        rate: l.rate,
        value: l.taxable,
        refType: "bill",
        refId: bill.id,
        runningQty,
        runningValue,
      });
    }

    set({
      bills: [...state.bills, bill],
      journals: [...state.journals, journal],
      stockMovements: [...state.stockMovements, ...newStockMovements],
    });

    return bill;
  },

  recordReceipt: (input) => {
    const state = get();
    const party = state.parties.find((p) => p.id === input.partyId)!;
    const receipt: Receipt = {
      id: uid("rct"),
      number: nextReceiptNo(),
      partyId: input.partyId,
      invoiceIds: input.invoiceIds,
      date: input.date,
      amount: input.amount,
      method: input.method,
      providerRef: input.providerRef,
      status: "verified",
      fee: 0,
      feeTax: 0,
      allocated: input.amount,
      createdAt: new Date().toISOString(),
    };

    // Allocate
    const updatedInvoices = state.invoices.map((inv) => ({ ...inv }));
    let remaining = input.amount;
    for (const invId of input.invoiceIds) {
      const inv = updatedInvoices.find((i) => i.id === invId);
      if (!inv) continue;
      const due = inv.total - inv.allocated;
      const applied = Math.min(due, remaining);
      inv.allocated += applied;
      remaining -= applied;
      if (remaining <= 0) break;
    }

    const lines: JournalLine[] = [];
    if (input.method === "cash") {
      lines.push({ accountCode: "1000", debit: input.amount, credit: 0 });
    } else {
      lines.push({ accountCode: "1100", debit: input.amount, credit: 0 });
    }
    lines.push({
      accountCode: "1300",
      debit: 0,
      credit: input.amount,
      partyId: input.partyId,
      refType: "receipt",
      refId: receipt.id,
    });
    const journal: Journal = {
      id: uid("jv"),
      number: nextJournalNo(),
      date: input.date,
      source: "payments.receipt",
      refId: receipt.id,
      description: `Receipt ${receipt.number} from ${party.name}`,
      lines,
      postedAt: new Date().toISOString(),
    };

    set({
      receipts: [...state.receipts, receipt],
      invoices: updatedInvoices,
      journals: [...state.journals, journal],
    });

    return receipt;
  },

  recordPayment: (input) => {
    const state = get();
    const party = state.parties.find((p) => p.id === input.partyId)!;
    const payment: Payment = {
      id: uid("pmt"),
      number: nextPaymentNo(),
      partyId: input.partyId,
      billIds: input.billIds,
      date: input.date,
      amount: input.amount,
      method: input.method,
      status: "verified",
      allocated: input.amount,
      createdAt: new Date().toISOString(),
    };

    const updatedBills = state.bills.map((b) => ({ ...b }));
    let remaining = input.amount;
    for (const bId of input.billIds) {
      const bill = updatedBills.find((b) => b.id === bId);
      if (!bill) continue;
      const due = bill.total - bill.allocated;
      const applied = Math.min(due, remaining);
      bill.allocated += applied;
      remaining -= applied;
      if (remaining <= 0) break;
    }

    const lines: JournalLine[] = [
      { accountCode: "2100", debit: input.amount, credit: 0, partyId: input.partyId, refType: "payment", refId: payment.id },
    ];
    if (input.method === "cash") {
      lines.push({ accountCode: "1000", debit: 0, credit: input.amount });
    } else {
      lines.push({ accountCode: "1100", debit: 0, credit: input.amount });
    }
    const journal: Journal = {
      id: uid("jv"),
      number: nextJournalNo(),
      date: input.date,
      source: "payments.payout",
      refId: payment.id,
      description: `Payment ${payment.number} to ${party.name}`,
      lines,
      postedAt: new Date().toISOString(),
    };

    set({
      payments: [...state.payments, payment],
      bills: updatedBills,
      journals: [...state.journals, journal],
    });

    return payment;
  },

  // ----- persistence / e-invoice / verification -----

  replaceState: (payload) => {
    // Re-sync document counters so new postings continue the numbering.
    syncCounters(payload);
    set((s) => ({
      business: payload.business,
      accounts: payload.accounts,
      parties: payload.parties,
      items: payload.items,
      invoices: payload.invoices,
      bills: payload.bills,
      receipts: payload.receipts,
      payments: payload.payments,
      journals: payload.journals,
      stockMovements: payload.stockMovements,
      purchaseReturns: payload.purchaseReturns ?? [],
      supplierAdjustments: payload.supplierAdjustments ?? [],
      partner: payload.appState?.partner
        ? { ...s.partner, ...payload.appState.partner }
        : s.partner,
      costCenters: payload.appState?.costCenters ?? s.costCenters,
      budgets: payload.appState?.budgets ?? s.budgets,
      periodLocks: payload.appState?.periodLocks ?? s.periodLocks,
      invoiceTemplate: payload.appState?.invoiceTemplate
        ? { ...s.invoiceTemplate, ...payload.appState.invoiceTemplate }
        : s.invoiceTemplate,
      customFields: payload.appState?.customFields ?? s.customFields,
      settings: payload.appState?.settings
        ? { ...s.settings, ...payload.appState.settings }
        : s.settings,
      // activeModule / selectedPeriod / triggers are UI state — untouched.
    }));
  },

  attachIrn: (invoiceId, irn) =>
    set((s) => ({
      invoices: s.invoices.map((inv) =>
        inv.id === invoiceId
          ? { ...inv, irn: irn.irn, irnAckNo: irn.ackNo, irnAckDt: irn.ackDt }
          : inv,
      ),
    })),

  verifyReceipt: (receiptId, providerRef) =>
    set((s) => ({
      receipts: s.receipts.map((r) =>
        r.id === receiptId
          ? { ...r, status: "verified" as const, providerRef: r.providerRef ?? providerRef }
          : r,
      ),
    })),
}));

// ---------- derived selectors ----------

export function accountBalance(accounts: Account[], journals: Journal[], code: string): number {
  // Opening balance is captured by the opening journal entry (source: migration.opening),
  // so we do NOT add acc.openingBalance here to avoid double-counting.
  let bal = 0;
  for (const j of journals) {
    for (const l of j.lines) {
      if (l.accountCode === code) {
        bal += l.debit - l.credit;
      }
    }
  }
  return bal;
}

export function partyReceivable(partyId: string, state: AppState): number {
  const opening = state.parties.find((p) => p.id === partyId)?.openingReceivable ?? 0;
  const invoices = state.invoices.filter((i) => i.partyId === partyId);
  const billed = invoices.reduce((s, i) => s + i.total, 0);
  const allocated = invoices.reduce((s, i) => s + i.allocated, 0);
  const openingReceipts = state.receipts
    .filter((r) => r.partyId === partyId && r.invoiceIds.length === 0)
    .reduce((s, r) => s + r.amount, 0);
  return opening + billed - allocated - openingReceipts;
}

export function partyPayable(partyId: string, state: AppState): number {
  const opening = state.parties.find((p) => p.id === partyId)?.openingPayable ?? 0;
  const bills = state.bills.filter((b) => b.partyId === partyId);
  const billed = bills.reduce((s, b) => s + b.total, 0);
  const allocated = bills.reduce((s, b) => s + b.allocated, 0);
  const returned = bills.reduce((s, b) => s + (b.returned ?? 0), 0);
  return opening + billed - allocated - returned;
}
