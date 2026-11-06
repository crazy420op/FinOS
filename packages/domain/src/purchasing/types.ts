import type { BusinessDate, Instant } from "../dates.js";
import type { BusinessId, DocumentId, PartyId } from "../ids.js";
import type { Decimal, Money } from "../money/index.js";
import type { SupplyType, TaxLine } from "../tax/types.js";

export type PurchaseOrderStatus =
  | "DRAFT"
  | "APPROVED"
  | "PARTLY_RECEIVED"
  | "RECEIVED"
  | "CLOSED"
  | "CANCELLED";

export interface PurchaseOrderLine {
  id: string;
  itemId?: string;
  description: string;
  quantity: Decimal;
  unitPrice: Decimal;
}

export interface PurchaseOrder {
  id: DocumentId;
  businessId: BusinessId;
  number: string;
  status: PurchaseOrderStatus;
  supplierPartyId: PartyId;
  orderDate: BusinessDate;
  lines: PurchaseOrderLine[];
  version: number;
  createdAt: Instant;
}

export interface BillLine {
  id: string;
  itemId?: string;
  taxCategoryId: string;
  description: string;
  hsn: string;
  quantity: Decimal;
  unitPrice: Decimal;
  discountRate: Decimal;
  taxableValue: Money;
  taxLines: TaxLine[];
  taxAmount: Money;
  lineTotal: Money;
}

export interface BillTotals {
  taxable: Money;
  tax: Money;
  total: Money;
}

export type BillStatus = "POSTED" | "CANCELLED";

export interface Bill {
  id: DocumentId;
  businessId: BusinessId;
  number: string;
  status: BillStatus;
  supplierPartyId: PartyId;
  supplierRef?: string;
  billDate: BusinessDate;
  dueDate?: BusinessDate;
  purchaseOrderId?: DocumentId;
  supplyType: SupplyType;
  lines: BillLine[];
  totals: BillTotals;
  journalIds: string[];
  createdAt: Instant;
  postedAt?: Instant;
}

export interface SupplierAdjustment {
  id: DocumentId;
  businessId: BusinessId;
  number: string;
  kind: "DEBIT_NOTE" | "CREDIT_NOTE";
  supplierPartyId: PartyId;
  billId?: DocumentId;
  reason: string;
  amount: Money;
  /** Input-tax impact: a credit note reduces recorded input tax; debit note adds. */
  inputTaxAdjustment: Money;
  journalId?: string;
  postedAt?: Instant;
}

/** A payment made to a supplier against a posted bill. */
export interface BillPayment {
  id: DocumentId;
  businessId: BusinessId;
  billId: DocumentId;
  supplierPartyId: PartyId;
  amount: Money;
  businessDate: BusinessDate;
  method: "BANK_TRANSFER" | "UPI" | "CASH" | "OTHER";
  bankAccountCode?: string;
  /** Bank UTR / provider reference used for duplicate detection and matching. */
  reference?: string;
  journalId?: string;
  createdAt: Instant;
}

export interface PurchaseReturnLine {
  billLineId: string;
  itemId?: string;
  description: string;
  quantity: Decimal;
  /** Original purchase cost for the returned quantity (exclusive of tax). */
  taxableValue: Money;
  /** Value actually removed from inventory (capped at the value on hand). */
  inventoryValue: Money;
  taxLines: TaxLine[];
  taxAmount: Money;
  total: Money;
}

/** A supplier return linked to the original bill; stock leaves at original cost. */
export interface PurchaseReturn {
  id: DocumentId;
  businessId: BusinessId;
  number: string;
  billId: DocumentId;
  supplierPartyId: PartyId;
  reason: string;
  businessDate: BusinessDate;
  lines: PurchaseReturnLine[];
  taxableValue: Money;
  inventoryValue: Money;
  taxAmount: Money;
  total: Money;
  journalId?: string;
  stockJournalId?: string;
  postedAt: Instant;
}
