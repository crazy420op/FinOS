import { NextRequest } from "next/server";
import { withAuth, apiError, setCors } from "../_lib";
import { generateUpiLink } from "@/lib/payments";

export async function POST(req: NextRequest) {
  return setCors(await withAuth(req, async () => {
    const body = await req.json().catch(() => ({}));
    const upiId = body.upi_id ?? "anandtraders@upi";
    const payeeName = body.payee_name ?? "Anand Traders";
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
