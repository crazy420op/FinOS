import type { BusinessDate, Instant } from "../dates.js";
import type { BusinessId, DocumentId, PartyId } from "../ids.js";
import type { Decimal, Money } from "../money/index.js";
import type { SupplyType, TaxLine } from "../tax/types.js";

export type InvoiceStatus = "DRAFT" | "VALIDATED" | "POSTED" | "CANCELLED";

export interface PartySnapshot {
  partyId: PartyId;
  name: string;
  gstin?: string;
  stateCode: string;
  addressLines: string[];
}

export interface InvoiceLineInput {
  id: string;
  itemId?: string;
  /** Required when no itemId; otherwise resolved from the item. */
  taxCategoryId?: string;
  description: string;
  hsn: string;
  quantity: Decimal;
  unit: string;
  /** Unit price exclusive of tax (scale 6). */
  unitPrice: Decimal;
  /** Fractional discount on the gross line amount (scale 6, 0 = none). */
  discountRate: Decimal;
}

export interface InvoiceLine extends InvoiceLineInput {
  taxableValue: Money;
  taxLines: TaxLine[];
  taxAmount: Money;
  lineTotal: Money;
  /** COGS captured at posting (only when the line has an item). */
  cogs?: Money;
}

export interface InvoiceTotals {
  taxable: Money;
  tax: Money;
  total: Money;
}

export interface Invoice {
  id: DocumentId;
  businessId: BusinessId;
  seriesId: string;
  /** Allocated at posting; empty for drafts. */
  number: string;
  status: InvoiceStatus;
  version: number;
  buyerPartyId: PartyId;
  buyerSnapshot?: PartySnapshot;
  placeOfSupply: string;
  supplyType: SupplyType;
  invoiceDate: BusinessDate;
  dueDate?: BusinessDate;
  /** Free text shown on the printed invoice (document metadata, not ledger). */
  notes?: string;
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  journalIds: string[];
  createdAt: Instant;
  postedAt?: Instant;
  cancelledAt?: Instant;
  cancellationReason?: string;
}

export interface DocumentSeries {
  id: string;
  businessId: BusinessId;
  documentType: "INVOICE" | "CREDIT_NOTE" | "PURCHASE_ORDER" | "BILL" | "PURCHASE_RETURN";
  prefix: string;
  nextNumber: number;
  financialYear: string;
}

export type CreditNoteStatus = "POSTED" | "CANCELLED";

export interface CreditNoteLine extends InvoiceLine {
  /** The original invoice line this note credits. */
  invoiceLineId: string;
}

export interface CreditNote {
  id: DocumentId;
  businessId: BusinessId;
  number: string;
  status: CreditNoteStatus;
  invoiceId: DocumentId;
  buyerPartyId: PartyId;
  businessDate: BusinessDate;
  reason: string;
  lines: CreditNoteLine[];
  totals: InvoiceTotals;
  journalIds: string[];
  /** Journal that restores inventory and reverses COGS, when goods returned. */
  stockJournalId?: string;
  createdAt: Instant;
  postedAt?: Instant;
  createdBy?: string;
}
