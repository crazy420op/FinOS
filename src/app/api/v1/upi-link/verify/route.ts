// POST /api/v1/upi-link/verify — simulated payment-gateway webhook.
// Body: { txnRef, receiptId? , amountPaise }
// In production this endpoint is called by Razorpay/UPI switch webhooks
// (signature-verified); here we validate the reference + amount against the
// persisted receipts and return a verification verdict the client applies
// via store.verifyReceipt().
import { NextRequest, NextResponse } from "next/server";
import { authenticate, apiError } from "../../_lib";
import { loadState } from "@/lib/server/stateRepo";

export async function POST(req: NextRequest) {
  if (!authenticate(req)) {
    return apiError(401, "unauthorized", "Missing or invalid API key.");
  }
  const body = await req.json().catch(() => ({}));
  const txnRef: string | undefined = body.txnRef;
  if (!txnRef) {
    return apiError(400, "bad_request", "Body must be { txnRef, receiptId?, amountPaise? }");
  }

  const state = await loadState();

  // Find the receipt by providerRef or explicit receiptId
  const receipt =
    state.receipts.find((r) => r.providerRef === txnRef) ??
    (body.receiptId
      ? state.receipts.find((r) => r.id === body.receiptId)
      : undefined);

  if (!receipt) {
    return NextResponse.json({
      data: {
        verified: false,
        reason: `No receipt found for txnRef ${txnRef}`,
      },
    });
  }

  // Amount check (when provided)
  if (body.amountPaise !== undefined && Number(body.amountPaise) !== Number(receipt.amount)) {
    return NextResponse.json({
      data: {
        verified: false,
        reason: `Amount mismatch: webhook ₹${(Number(body.amountPaise) / 100).toFixed(2)} vs receipt ₹${(receipt.amount / 100).toFixed(2)}`,
      },
    });
  }

  return NextResponse.json({
    data: {
      verified: true,
      receiptId: receipt.id,
      receiptNumber: receipt.number,
      partyId: receipt.partyId,
      amountPaise: receipt.amount,
      method: receipt.method,
      providerRef: txnRef,
      paidAt: new Date().toISOString(),
      upiTxnId: `UPI${Date.now().toString().slice(-12)}`,
      note: "Simulated gateway webhook — matches Razorpay payment.captured shape",
    },
  });
}
