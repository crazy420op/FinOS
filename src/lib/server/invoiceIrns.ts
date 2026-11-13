import type { PersistedPayload } from "@/lib/store";
import type { Db } from "@finos/database";
import { pg } from "./pg";

// Presentation and PDFs attach only verified active LIVE evidence. Demo results
// remain available on the explicitly labelled generation/status response.
export async function attachInvoiceIrns(snapshot: PersistedPayload, businessId: string, db: Db = pg()): Promise<void> {
  const rows = await db.withBusiness(businessId, async (client) => (await client.query<{ invoice_id: string; irn: string; ack_no: string; ack_dt: Date }>("SELECT invoice_id,irn,ack_no,ack_dt FROM finos.irn_artifacts WHERE business_id=$1 AND environment='LIVE' AND verified_live AND status='ACTIVE'",[businessId])).rows);
  const byId = new Map(rows.map((row) => [row.invoice_id,row]));
  for (const invoice of snapshot.invoices) {
    delete invoice.irn; delete invoice.irnAckNo; delete invoice.irnAckDt;
    const row = byId.get(invoice.id);
    if (row) { invoice.irn = row.irn; invoice.irnAckNo = Number(row.ack_no); invoice.irnAckDt = new Date(row.ack_dt).toISOString(); }
  }
}
