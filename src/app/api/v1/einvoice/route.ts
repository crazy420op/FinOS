// POST /api/v1/einvoice — IRN generation via the NIC-compatible simulator.
// Body: { invoiceId } — invoice is resolved from the persisted state.
// Returns the full EInvoiceResponse (AckNo, AckDt, IRN) or validation errors.
// IRN artifacts are persisted and returned on repeated requests.
import { NextRequest, NextResponse } from "next/server";
import { apiError, handleApiError, requireApiOrSession } from "../_lib";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { generateIrn, validateForIrn } from "@/lib/server/irnSim";
import { authPool } from "@/lib/server/authDb";

export async function POST(req: NextRequest) {
  try {
  const { businessId, auth } = await requireApiOrSession(req, "sales.post");
  if (process.env.NODE_ENV === "production") return apiError(501, "IRN_PROVIDER_NOT_CONFIGURED", "Live e-invoicing is not configured for this deployment.");
  const body = await req.json().catch(() => ({}));
  const invoiceId = body.invoiceId;
  if (!invoiceId) return apiError(400, "bad_request", "Body must be { invoiceId }");
  const state = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId });
  const inv = state.invoices.find((i) => i.id === invoiceId || i.number === invoiceId);
  if (!inv) {
    return apiError(404, "not_found", `Invoice ${invoiceId} not found`);
  }
  const party = state.parties.find((p) => p.id === inv.partyId);
  if (!party) {
    return apiError(404, "not_found", `Party for invoice ${inv.number} not found`);
  }

  const existing = (await authPool().query(
    "SELECT irn, ack_no, ack_dt FROM finos.invoice_irns WHERE business_id = $1 AND invoice_id = $2",
    [businessId, inv.id],
  )).rows[0];
  if (existing) return NextResponse.json({ data: { ok: true, invoiceId: inv.id, response: {
    Status: 1, Irn: existing.irn, AckNo: Number(existing.ack_no), AckDt: new Date(existing.ack_dt).toISOString(),
  } } });

  // Fast-fail with the full validation report (helpful for the UI)
  const errors = validateForIrn(inv, party, state.business);
  if (errors.length > 0) {
    return NextResponse.json({
      data: {
        ok: false,
        errors,
        response: {
          InfoDtls: { StatusCd: "0", StatusDesc: errors.map((e) => `${e.field}: ${e.message}`).join("; ") },
          Status: 0,
        },
      },
    });
  }

  const response = await generateIrn(inv, party, state.business, state.items);
  if (response.Status === 1 && response.Irn && response.AckNo && response.AckDt) {
    await authPool().query(`INSERT INTO finos.invoice_irns (business_id, invoice_id, irn, ack_no, ack_dt)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (business_id, invoice_id) DO NOTHING`,
      [businessId, inv.id, response.Irn, String(response.AckNo), response.AckDt]);
    const persisted = (await authPool().query(
      "SELECT irn, ack_no, ack_dt FROM finos.invoice_irns WHERE business_id = $1 AND invoice_id = $2",
      [businessId, inv.id],
    )).rows[0];
    response.Irn = persisted.irn;
    response.AckNo = Number(persisted.ack_no);
    response.AckDt = new Date(persisted.ack_dt).toISOString();
  }
  return NextResponse.json({
    data: {
      ok: response.Status === 1,
      response,
      invoiceId: inv.id,
    },
  });
  } catch (error) { return handleApiError(error); }
}
