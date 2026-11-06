// GET /api/v1/invoices/[id]/pdf — renders the invoice as a professional
// GST tax-invoice PDF with UPI scan-to-pay QR + e-invoice QR.
// Auth: session cookie or per-business API key header.
import { NextRequest, NextResponse } from "next/server";
import { handleApiError, requireApiOrSession } from "../../../_lib";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { buildInvoicePdf } from "@/lib/server/invoicePdf";
import { attachInvoiceIrns } from "@/lib/server/invoiceIrns";
import { authPool } from "@/lib/server/authDb";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
  const { businessId, auth } = await requireApiOrSession(req, "sales.view", { mutation: false });
  const { id } = await params;
  const state = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId });
  await attachInvoiceIrns(state, businessId);
  const inv = state.invoices.find((i) => i.id === id || i.number === id);
  if (!inv) {
    return NextResponse.json(
      { error: { code: "not_found", message: `Invoice ${id} not found` } },
      { status: 404 },
    );
  }
  const party = state.parties.find((p) => p.id === inv.partyId);
  if (!party) {
    return NextResponse.json(
      { error: { code: "not_found", message: `Party for invoice ${inv.number} not found` } },
      { status: 404 },
    );
  }
  const pdf = await buildInvoicePdf({
    invoice: inv,
    party,
    business: state.business,
    upiId: auth?.view.business.upiId ?? (await authPool().query("SELECT upi_id FROM finos.businesses WHERE id = $1", [businessId])).rows[0]?.upi_id ?? "",
  });
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${inv.number}.pdf"`,
    },
  });
  } catch (error) { return handleApiError(error); }
}
