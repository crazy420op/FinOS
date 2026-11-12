import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { runCommand } from "@/lib/server/workspace";
import { InputError, expectedVersion, jsonBody, money, optionalString, requiredEnum, requiredString } from "@/lib/server/commands";

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "collect.allocate"); const body = await jsonBody(request); const rows = body.items;
    if (!Array.isArray(rows) || rows.length === 0) throw new InputError("items must contain at least one allocation");
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => {
      const allocations = workspace.services.payments.allocate(businessId, requiredString(body, "receiptId"), rows.map((row) => { const r = row as Record<string, unknown>; return { amount: money(r.amount), targetType: requiredEnum(r, "targetType", ["INVOICE", "ADVANCE"] as const), targetId: optionalString(r, "targetId"), partyId: optionalString(r, "partyId") }; }), requiredString(body, "businessDate"), auth?.userId);
      return { allocations: allocations.map((a) => ({ id: a.id, amountPaise: a.amount.paise.toString(), targetType: a.targetType, targetId: a.targetId, partyId: a.partyId })) };
    });
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
