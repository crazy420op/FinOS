import { NextRequest } from "next/server";
import { withAuth, apiError, setCors } from "../_lib";
import { generateUpiLink } from "@/lib/payments";

export async function POST(req: NextRequest) {
  return setCors(await withAuth(req, async (snapshot) => {
    const body = await req.json().catch(() => ({}));
    const upiId = snapshot.business.upiId;
    if (!upiId) return apiError(400, "upi_not_configured", "Set the business UPI ID before creating payment links");
    const payeeName = snapshot.business.legalName || snapshot.business.name;
    const amountPaise = Number(body.amount_paise);
    const txnNote = body.txn_note ?? "";
    const txnRef = body.txn_ref ?? `FINOS-${Date.now()}`;
    if (!amountPaise || amountPaise <= 0) {
      return apiError(400, "bad_request", "amount_paise is required and must be > 0");
    }
    const link = await generateUpiLink({ upiId, payeeName, amountPaise, txnNote, txnRef });
    return Response.json({ data: link });
  }, "collect.record"));
}
