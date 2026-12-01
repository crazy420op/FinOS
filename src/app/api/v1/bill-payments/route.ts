import { apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { InputError, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, money, requiredBusinessDate, requiredEnum, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export function OPTIONS() { return apiOptions(); }

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "purchases.pay");
    const body = await jsonBody(request);
    if (!Array.isArray(body.items) || !body.items.length) throw new InputError("Select at least one bill");
    const businessDate = requiredBusinessDate(body, "businessDate");
    const method = requiredEnum(body, "method", ["BANK_TRANSFER", "UPI", "CASH", "OTHER"] as const);
    const items = (body.items as unknown[]).map((row) => {
      const r = row as Record<string, unknown>;
      return { billId: requiredString(r, "billId"), amount: money(r.amount) };
    });
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const execute = () => ({
        paymentIds: items.map((row) => workspace.services.purchasing.recordBillPayment({
          businessId,
          billId: row.billId,
          amount: row.amount,
          businessDate,
          method,
          createdBy: auth?.userId,
        }).id),
      });
      const res = executeIdempotent(workspace, businessId, "bill-payment.batch", key, body, execute);
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("bill-payment.batch", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
