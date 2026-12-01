import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { runCommand } from "@/lib/server/workspace";
import { InputError, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, money, optionalString, requiredBusinessDate, requiredEnum, requiredExpectedVersion, requiredString } from "@/lib/server/commands";

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "collect.allocate");
    const body = await jsonBody(request);
    const rows = body.items;
    if (!Array.isArray(rows) || rows.length === 0) throw new InputError("items must contain at least one allocation");
    const receiptId = requiredString(body, "receiptId");
    const businessDate = requiredBusinessDate(body, "businessDate");
    const items = rows.map((row) => {
      const r = row as Record<string, unknown>;
      return { amount: money(r.amount), targetType: requiredEnum(r, "targetType", ["INVOICE", "ADVANCE"] as const), targetId: optionalString(r, "targetId"), partyId: optionalString(r, "partyId") };
    });
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "receipt.allocate", key, body, () => {
        const allocations = workspace.services.payments.allocate(businessId, receiptId, items, businessDate, auth?.userId);
        return { allocations: allocations.map((a) => ({ id: a.id, amountPaise: a.amount.paise.toString(), targetType: a.targetType, targetId: a.targetId, partyId: a.partyId })) };
      });
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("receipt.allocate", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
