import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { InputError, expectedVersion, jsonBody, jsonSafe, money, optionalString, requiredString } from "@/lib/server/commands";
import { Money } from "@finos/domain";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request) {
  try { const { businessId, auth } = await requireApiOrSession(request, "purchases.post"); const body = await jsonBody(request); const kind = requiredString(body, "kind").toUpperCase(); if (kind !== "DEBIT_NOTE" && kind !== "CREDIT_NOTE") throw new InputError("kind must be DEBIT_NOTE or CREDIT_NOTE"); const taxInput = body.inputTaxAdjustment == null || body.inputTaxAdjustment === "" ? Money.zero() : money(body.inputTaxAdjustment); const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => { const adjustment = workspace.services.purchasing.recordSupplierAdjustment({ businessId, supplierPartyId: requiredString(body, "supplierPartyId"), kind, amount: money(body.amount), inputTaxAdjustment: taxInput, reason: requiredString(body, "reason"), goodsReturn: body.goodsReturn === true, billDate: requiredString(body, "businessDate"), adjustmentId: optionalString(body, "adjustmentId"), createdBy: auth?.userId }); return { adjustment: jsonSafe(adjustment) }; }); return setCors(apiOk(outcome.result, { version: outcome.version.toString() })); } catch (error) { return setCors(handleApiError(error)); }
}
