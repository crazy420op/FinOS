import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, money, optionalEnum, optionalString, requiredBusinessDate, requiredExpectedVersion } from "@/lib/server/commands";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, auth, business } = await requireApiOrSession(request, "purchases.pay");
    const { id } = await params;
    const body = await jsonBody(request);
    const input = {
      businessId,
      billId: id,
      amount: money(body.amount),
      businessDate: requiredBusinessDate(body, "businessDate"),
      method: optionalEnum(body, "method", ["BANK_TRANSFER", "UPI", "CASH", "OTHER"] as const),
      bankAccountCode: optionalString(body, "bankAccountCode"),
      reference: optionalString(body, "reference"),
      paymentId: optionalString(body, "paymentId"),
      createdBy: auth?.userId,
    };
    const key = idempotencyKey(request);
    const operation = `bill.payment:${id}`;
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, operation, key, body, () => {
        const payment = workspace.services.purchasing.recordBillPayment(input);
        return { paymentId: payment.id };
      });
      const snapshot = buildUiSnapshot(workspace, business);
      return { ...res.result, replayed: res.replayed, payment: snapshot.payments.find((row) => row.id === res.result.paymentId) };
    }, idempotencyReplay(operation, key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
