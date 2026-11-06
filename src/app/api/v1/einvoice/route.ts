// POST /api/v1/einvoice — IRN generation via the NIC-compatible simulator.
// Body: { invoiceId } — invoice is resolved from the persisted state.
// Returns the full EInvoiceResponse (AckNo, AckDt, IRN) or validation errors.
// The client attaches the artifacts to the invoice via store.attachIrn().
import { NextRequest, NextResponse } from "next/server";
import { authenticate, apiError } from "../_lib";
import { loadState } from "@/lib/server/stateRepo";
import { generateIrn, validateForIrn } from "@/lib/server/irnSim";

export async function POST(req: NextRequest) {
  if (!authenticate(req)) {
    return apiError(401, "unauthorized", "Missing or invalid API key.");
  }
  const body = await req.json().catch(() => ({}));
  const invoiceId = body.invoiceId;
  if (!invoiceId) {
    return apiError(400, "bad_request", "Body must be { invoiceId }");
  }
  const state = await loadState();
  const inv = state.invoices.find((i) => i.id === invoiceId || i.number === invoiceId);
  if (!inv) {
    return apiError(404, "not_found", `Invoice ${invoiceId} not found`);
  }
  const party = state.parties.find((p) => p.id === inv.partyId);
  if (!party) {
    return apiError(404, "not_found", `Party for invoice ${inv.number} not found`);
  }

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
  return NextResponse.json({
    data: {
      ok: response.Status === 1,
      response,
      invoiceId: inv.id,
    },
  });
}
