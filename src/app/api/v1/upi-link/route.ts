import { NextRequest } from "next/server";
import { withAuth, apiError, setCors } from "../_lib";
import { generateUpiLink } from "@/lib/payments";
import { jsonBody } from "@/lib/server/commands";

export async function POST(req: NextRequest) {
  return setCors(await withAuth(req, async (snapshot) => {
    const body = await jsonBody(req);
    const upiId = snapshot.business.upiId;
    if (!upiId) return apiError(400, "upi_not_configured", "Set the business UPI ID before creating payment links");
    const payeeName = snapshot.business.legalName || snapshot.business.name;
    const amountPaise = Number(body.amount_paise);
    const txnNote = typeof body.txn_note === "string" ? body.txn_note : "";
    const txnRef = typeof body.txn_ref === "string" ? body.txn_ref : `FINOS-${Date.now()}`;
    // Input cap: integer paise only, at most 10000000000 paise (₹10 crore), so
    // a typo or hostile payload cannot mint an unbounded payment link.
    const MAX_AMOUNT_PAISE = 10000000000;
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > MAX_AMOUNT_PAISE) {
      return apiError(400, "bad_request", "amount_paise is required and must be a positive integer of at most 10000000000 paise (₹10 crore)");
    }
    const link = await generateUpiLink({ upiId, payeeName, amountPaise, txnNote, txnRef });
    return Response.json({ data: link });
  }, "collect.record"));
}
