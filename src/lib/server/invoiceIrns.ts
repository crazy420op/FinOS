import type { PersistedPayload } from "@/lib/store";
import { authPool } from "./authDb";

export async function attachInvoiceIrns(snapshot: PersistedPayload, businessId: string): Promise<void> {
  const rows = (await authPool().query("SELECT invoice_id, irn, ack_no, ack_dt FROM finos.invoice_irns WHERE business_id = $1", [businessId])).rows;
  const byId = new Map(rows.map((row) => [row.invoice_id as string, row]));
  for (const invoice of snapshot.invoices) {
    const row = byId.get(invoice.id);
    if (row) { invoice.irn = row.irn; invoice.irnAckNo = Number(row.ack_no); invoice.irnAckDt = new Date(row.ack_dt).toISOString(); }
  }
}
