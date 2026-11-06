import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { runCommand } from "@/lib/server/workspace";
import { expectedVersion, jsonBody, money, requiredString } from "@/lib/server/commands";

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "collect.allocate"); const body = await jsonBody(request); const rows = body.items;
    if (!Array.isArray(rows) || rows.length === 0) throw new Error("items must contain at least one allocation");
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => {
      const allocations = workspace.services.payments.allocate(businessId, requiredString(body, "receiptId"), rows.map((row) => { const r = row as Record<string, unknown>; return { amount: money(r.amount), targetType: requiredString(r, "targetType").toUpperCase() as "INVOICE" | "ADVANCE", targetId: typeof r.targetId === "string" ? r.targetId : undefined, partyId: typeof r.partyId === "string" ? r.partyId : undefined }; }), requiredString(body, "businessDate"), auth?.userId);
      return { allocations: allocations.map((a) => ({ id: a.id, amountPaise: a.amount.paise.toString(), targetType: a.targetType, targetId: a.targetId, partyId: a.partyId })) };
    });
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
