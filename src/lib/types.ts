// finOS domain types — single source of truth for the demo.
// Money is stored as integer paise (BIGINT) per the build plan §4.

export type ID = string;

export type PartyType = "customer" | "supplier" | "both";

export interface Party {
  id: ID;
  name: string;
  type: PartyType;
  gstin?: string;
  phone?: string;
  email?: string;
  city: string;
  state: string;
  placeOfSupply: string; // state code, e.g. "27-Maharashtra"
  creditDays: number;
  openingReceivable: number; // paise
  openingPayable: number; // paise
  createdAt: string;
}

export interface Item {
  id: ID;
  sku: string;
  name: string;
  hsn: string;
  unit: string;
  taxRate: number; // 0, 5, 12, 18, 28
  salePrice: number; // paise per unit
  purchasePrice: number; // paise per unit
  openingQty: number;
  openingValue: number; // paise
  reorderLevel: number;
}

export interface StockLocation {
  id: ID;
  name: string;
  active: boolean;
  code?: string;
  kind?: "WAREHOUSE" | "STORE" | "TRANSIT" | "QUARANTINE" | "OTHER";
  isDefault?: boolean;
  address?: unknown;
}

export type InvoiceStatus = "draft" | "validated" | "posted" | "cancelled";
export type CollectionState = "unpaid" | "partial" | "paid" | "overdue";

export interface InvoiceLine {
  id?: ID;
  itemId: ID;
  description: string;
  hsn: string;
  qty: number;
  rate: number; // paise per unit
  taxRate: number;
  taxable: number; // paise
  cgst: number; // paise
  sgst: number; // paise
  igst: number; // paise
  total: number; // paise
}

export interface Invoice {
  id: ID;
  number: string;
  partyId: ID;
  partySnapshot: {
    name: string;
    gstin?: string;
    placeOfSupply: string;
  };
  date: string; // YYYY-MM-DD
  dueDate?: string;
  status: InvoiceStatus;
  lines: InvoiceLine[];
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  allocated: number; // paise allocated against receipts
  credited?: number; // paise reversed by posted credit notes
  cogs: number; // paise
  isInterState: boolean;
  createdAt: string;
  notes?: string;
  // E-invoice artifacts (set by the IRN service)
  irn?: string;
  irnAckNo?: number;
  irnAckDt?: string;
}

export type BillStatus = "draft" | "posted";

export interface BillLine {
  id?: ID;
  itemId: ID;
  description: string;
  hsn: string;
  qty: number;
  rate: number;
  taxRate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

export interface Bill {
  id: ID;
  number: string;
  partyId: ID;
  partySnapshot: { name: string; gstin?: string; placeOfSupply: string };
  date: string;
  status: BillStatus;
  lines: BillLine[];
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  allocated: number;
  returned?: number; // paise returned against this bill via purchase returns
  createdAt: string;
}

export interface Receipt {
  id: ID;
  number: string;
  partyId: ID;
  invoiceIds: ID[];
  date: string;
  amount: number; // paise
  method: "upi" | "rtgs" | "cheque" | "cash" | "bank";
  providerRef?: string;
  status: "pending" | "verified" | "failed";
  fee?: number; // paise
  feeTax?: number; // paise
  allocated: number; // paise
  createdAt: string;
}

export interface Payment {
  id: ID;
  number: string;
  partyId: ID;
  billIds: ID[];
  date: string;
  amount: number;
  method: "rtgs" | "upi" | "cheque" | "cash";
  status: "pending" | "verified" | "failed";
  allocated: number;
  createdAt: string;
}

export interface PurchaseReturnRecord {
  id: ID;
  number: string;
  billId: ID;
  partyId: ID; // supplier
  date: string; // YYYY-MM-DD
  reason: string;
  taxable: number; // paise
  tax: number; // paise
  total: number; // paise
  journalId?: ID;
  createdAt: string;
}

export interface CreditNoteRecord {
  id: ID;
  number: string;
  invoiceId: ID;
  partyId: ID;
  date: string;
  reason: string;
  taxable: number;
  tax: number;
  total: number;
  lines: { invoiceLineId: ID; quantity: number }[];
}

export interface SupplierAdjustmentRecord {
  id: ID;
  number: string;
  kind: "DEBIT_NOTE" | "CREDIT_NOTE";
  partyId: ID; // supplier
  date: string; // YYYY-MM-DD
  reason: string;
  amount: number; // paise
  inputTaxAdjustment: number; // paise
  journalId?: ID;
  createdAt: string;
}

export interface StockMovement {
  id: ID;
  itemId: ID;
  date: string;
  type: "purchase" | "sale" | "return-in" | "return-out" | "adjustment" | "opening" | "transfer-in" | "transfer-out";
  qty: number; // positive in, negative out
  rate: number; // paise per unit
  value: number; // paise
  refType: "invoice" | "bill" | "manual" | "opening" | "transfer";
  refId?: ID;
  runningQty: number;
  runningValue: number;
}

export type AccountType =
  | "asset"
  | "liability"
  | "equity"
  | "income"
  | "expense";

export interface Account {
  code: string;
  name: string;
  type: AccountType;
  isControl: boolean;
  openingBalance: number; // paise — debit positive
}

export interface JournalLine {
  accountCode: string;
  debit: number;
  credit: number;
  partyId?: ID;
  refType?: string;
  refId?: ID;
  costCenterId?: ID; // optional — for segment reporting (branch / division / project)
}

export interface Journal {
  id: ID;
  number: string;
  date: string;
  source: string; // e.g. "INVOICE.post", "RECEIPT.record"
  refId?: ID;
  description: string;
  lines: JournalLine[];
  reversalOf?: ID;
  postedAt: string;
}

export interface Business {
  id: ID;
  address?: string;
  stateCode?: string;
  name: string;
  legalName: string;
  upiId?: string;
  gstin: string;
  city: string;
  state: string;
  placeOfSupply: string;
  fy: string;
  financialYearStartMonth?: number;
  period: string; // YYYY-MM
  currency: "INR";
}

export type ModuleKey =
  | "dashboard"
  | "sales"
  | "purchases"
  | "inventory"
  | "parties"
  | "collections"
  | "accounting"
  | "gst"
  | "reports"
  | "operations"
  | "partner"
  | "settings";
