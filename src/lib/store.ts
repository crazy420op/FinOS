"use client";

import { create } from "zustand";
import type {
  Account,
  Bill,
  Business,
  Invoice,
  Item,
  StockLocation,
  Journal,
  Party,
  Receipt,
  StockMovement,
  Payment,
  ModuleKey,
  PurchaseReturnRecord,
  CreditNoteRecord,
  SupplierAdjustmentRecord,
} from "./types";
import { BUSINESS } from "./seed";
import { uid } from "./money";
import type { CopilotFilter } from "./copilot/types";

// Shape of the persisted payload returned by GET /api/v1/state. Same fields
// as the store's data slices (UI state like activeModule is not persisted).
export interface PersistedPayload {
  business: Business;
  accounts: Account[];
  parties: Party[];
  items: Item[];
  locations: StockLocation[];
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  payments: Payment[];
  journals: Journal[];
  stockMovements: StockMovement[];
  purchaseReturns?: PurchaseReturnRecord[];
  creditNotes?: CreditNoteRecord[];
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
// reversed. Mirrors Tally's "Lock Dates" feature and is the foundation of
// audit-trail integrity for CAs. Locks are owned by the server; the store
// only hydrates and exposes them for display.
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
  locations: StockLocation[];
  invoices: Invoice[];
  bills: Bill[];
  receipts: Receipt[];
  payments: Payment[];
  journals: Journal[];
  stockMovements: StockMovement[];
  purchaseReturns: PurchaseReturnRecord[];
  creditNotes: CreditNoteRecord[];
  supplierAdjustments: SupplierAdjustmentRecord[];
  activeModule: ModuleKey;
  selectedPeriod: string; // YYYY-MM
  hasSelectedPeriod: boolean;
  workspaceRefreshError: string;
  setWorkspaceRefreshError: (message: string) => void;
  copilotFilter?: CopilotFilter;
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
  // Deeper accounting: cost centers, budgets, period locks.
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
  setCopilotFilter: (filter?: CopilotFilter) => void;
  bumpTrigger: (key: "newInvoice" | "newBill" | "newReceipt" | "newPayment" | "newParty" | "newItem" | "newJournal") => void;
  // Deeper accounting actions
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
  // Persistence: replace the whole data layer from a server snapshot.
  replaceState: (payload: PersistedPayload, options?: { preserveLocalSettings?: boolean }) => void;
  // E-invoice: attach IRN artifacts to a posted invoice.
  attachIrn: (invoiceId: string, irn: { irn: string; ackNo: number; ackDt: string }) => void;
  // UPI verification: mark a pending receipt verified with provider ref.
  verifyReceipt: (receiptId: string, providerRef: string) => void;
}


// ---------- store ----------

const seedBusiness = { ...BUSINESS, name: "Workspace", legalName: "Workspace" };

// The store is created during SSR and again during hydration, so any value
// derived from the current clock would differ between the two renders (the
// server month and the browser month are not the same). Start from the
// deterministic demo period instead; the workspace snapshot replaces it with
// the tenant's accounting period once /api/v1/state has loaded.
const DEFAULT_PERIOD = BUSINESS.period;

const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const useStore = create<AppState>((set) => ({
  business: seedBusiness,
  accounts: [],
  parties: [],
  items: [],
  locations: [],
  invoices: [],
  bills: [],
  receipts: [],
  payments: [],
  journals: [],
  stockMovements: [],
  purchaseReturns: [],
  creditNotes: [],
  supplierAdjustments: [],
  activeModule: "dashboard",
  selectedPeriod: DEFAULT_PERIOD,
  hasSelectedPeriod: false,
  workspaceRefreshError: "",
  setWorkspaceRefreshError: (message) => set({ workspaceRefreshError: message }),
  copilotFilter: undefined,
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
    code: "",
    tier: "Associate",
    commissionRatePct: 0,
    joinedAt: "",
  },
  costCenters: [],
  budgets: [],
  periodLocks: {},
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
  setPeriod: (p) => set({ selectedPeriod: p, hasSelectedPeriod: true }),
  setCopilotFilter: (copilotFilter) => set({ copilotFilter }),
  bumpTrigger: (key) => set((s) => ({ triggers: { ...s.triggers, [key]: s.triggers[key] + 1 } })),

  // ----- Deeper accounting: cost centers & budgets -----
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

  // ----- persistence / e-invoice / verification -----

  replaceState: (payload, { preserveLocalSettings = false } = {}) => {
    const defaults = useStore.getInitialState();
    // The server-rendered shell starts on DEFAULT_PERIOD. Follow the loaded
    // tenant period unless the user already picked one while it was loading.
    const businessPeriod = payload.business.period;
    const adoptBusinessPeriod =
      PERIOD_PATTERN.test(businessPeriod) &&
      !useStore.getState().hasSelectedPeriod &&
      useStore.getState().business === seedBusiness;
    set((s) => ({
      business: preserveLocalSettings ? s.business : payload.business,
      accounts: payload.accounts,
      parties: payload.parties,
      items: payload.items,
      locations: payload.locations,
      invoices: payload.invoices,
      bills: payload.bills,
      receipts: payload.receipts,
      payments: payload.payments,
      journals: payload.journals,
      stockMovements: payload.stockMovements,
      purchaseReturns: payload.purchaseReturns ?? [],
      creditNotes: payload.creditNotes ?? [],
      supplierAdjustments: payload.supplierAdjustments ?? [],
      partner: preserveLocalSettings ? s.partner : { ...defaults.partner, ...payload.appState?.partner },
      costCenters: preserveLocalSettings ? s.costCenters : payload.appState?.costCenters ?? defaults.costCenters,
      budgets: preserveLocalSettings ? s.budgets : payload.appState?.budgets ?? defaults.budgets,
      periodLocks: payload.appState?.periodLocks ?? defaults.periodLocks,
      invoiceTemplate: preserveLocalSettings ? s.invoiceTemplate : { ...defaults.invoiceTemplate, ...payload.appState?.invoiceTemplate },
      customFields: preserveLocalSettings ? s.customFields : payload.appState?.customFields ?? defaults.customFields,
      settings: preserveLocalSettings ? s.settings : { ...defaults.settings, ...payload.appState?.settings },
      selectedPeriod: adoptBusinessPeriod ? businessPeriod : s.selectedPeriod,
      // activeModule / triggers are UI state — untouched.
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
  const billed = invoices.reduce((s, i) => s + i.total - (i.credited ?? 0), 0);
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
