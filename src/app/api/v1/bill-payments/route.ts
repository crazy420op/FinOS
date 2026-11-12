import { apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { InputError, expectedVersion, idempotencyKey, idempotencyReplay, jsonBody, money, requiredBusinessDate, requestHash, requiredEnum, requiredString } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export function OPTIONS() { return apiOptions(); }

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "purchases.pay");
    const body = await jsonBody(request);
    if (!Array.isArray(body.items) || !body.items.length) throw new InputError("Select at least one bill");
    const key = idempotencyKey(request);
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => {
      const execute = () => ({ paymentIds: (body.items as Record<string, unknown>[]).map((row) => workspace.services.purchasing.recordBillPayment({
        businessId, billId: requiredString(row, "billId"), amount: money(row.amount),
        businessDate: requiredBusinessDate(body, "businessDate"),
        method: requiredEnum(body, "method", ["BANK_TRANSFER", "UPI", "CASH", "OTHER"] as const),
        createdBy: auth?.userId,
      }).id) });
      return key ? workspace.services.idempotency.run(businessId, "bill-payment.batch", key, requestHash(body), execute) : { result: execute(), replayed: false };
    }, idempotencyReplay("bill-payment.batch", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
