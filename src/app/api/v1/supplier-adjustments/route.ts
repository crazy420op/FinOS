import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { InputError, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, money, optionalString, requiredBusinessDate, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { Money } from "@finos/domain";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "purchases.post");
    const body = await jsonBody(request);
    const kind = requiredString(body, "kind").toUpperCase();
    if (kind !== "DEBIT_NOTE" && kind !== "CREDIT_NOTE") throw new InputError("kind must be DEBIT_NOTE or CREDIT_NOTE");
    const taxInput = body.inputTaxAdjustment == null || body.inputTaxAdjustment === "" ? Money.zero() : money(body.inputTaxAdjustment);
    const input = {
      businessId,
      supplierPartyId: requiredString(body, "supplierPartyId"),
      kind: kind as "DEBIT_NOTE" | "CREDIT_NOTE",
      amount: money(body.amount),
      inputTaxAdjustment: taxInput,
      reason: requiredString(body, "reason"),
      goodsReturn: body.goodsReturn === true,
      billDate: requiredBusinessDate(body, "businessDate"),
      adjustmentId: optionalString(body, "adjustmentId"),
      createdBy: auth?.userId,
    };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "supplier.adjustment", key, body, () => {
        const adjustment = workspace.services.purchasing.recordSupplierAdjustment(input);
        return { adjustment: jsonSafe(adjustment) };
      });
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("supplier.adjustment", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
