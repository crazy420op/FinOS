import type { Invoice } from "./types";

export function invoiceOutstanding(invoice: Invoice): number {
  return Math.max(0, invoice.total - invoice.allocated - (invoice.credited ?? 0));
}
