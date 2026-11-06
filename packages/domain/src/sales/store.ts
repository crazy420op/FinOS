import type { BusinessId, DocumentId } from "../ids.js";
import type { CreditNote, DocumentSeries, Invoice } from "./types.js";

export interface SalesStore {
  listInvoices(businessId: BusinessId): Invoice[];
  getInvoice(businessId: BusinessId, id: DocumentId): Invoice | undefined;
  findInvoiceByNumber(businessId: BusinessId, number: string): Invoice | undefined;
  insertInvoice(invoice: Invoice): void;
  /** Replace a draft invoice with its posted/cancelled form in place. */
  insertInvoiceReplacingDraft(invoice: Invoice): void;
  /** Draft-only replace guarded by expected version. */
  updateInvoice(invoice: Invoice, expectedVersion: number): void;
  hasInvoiceNumber(businessId: BusinessId, seriesId: string, number: string): boolean;

  listSeries(businessId: BusinessId): DocumentSeries[];
  getSeries(businessId: BusinessId, id: string): DocumentSeries | undefined;
  upsertSeries(series: DocumentSeries): void;

  listCreditNotes(businessId: BusinessId): CreditNote[];
  getCreditNote(businessId: BusinessId, id: DocumentId): CreditNote | undefined;
  insertCreditNote(note: CreditNote): void;
}
