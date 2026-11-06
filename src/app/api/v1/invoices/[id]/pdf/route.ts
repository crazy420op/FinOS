// GET /api/v1/invoices/[id]/pdf — renders the invoice as a professional
// GST tax-invoice PDF with UPI scan-to-pay QR + e-invoice QR.
// Auth: x-api-key header OR ?api_key= (so a plain <a href> download works).
import { NextRequest, NextResponse } from "next/server";
import { authenticate } from "../../../_lib";
import { loadState } from "@/lib/server/stateRepo";
import { buildInvoicePdf } from "@/lib/server/invoicePdf";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!authenticate(req)) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Missing or invalid API key." } },
      { status: 401 },
    );
  }
  const { id } = await params;
  const state = await loadState();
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
    upiId: "anandtraders@upi",
  });
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${inv.number}.pdf"`,
    },
  });
}
