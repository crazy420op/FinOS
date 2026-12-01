import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { InputError, decimal, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, optionalString, requiredBusinessDate, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "purchases.return");
    const { id } = await params;
    const body = await jsonBody(request);
    const rows = body.lines;
    if (!Array.isArray(rows) || !rows.length) throw new InputError("lines must contain at least one return line");
    const input = {
      businessId,
      billId: id,
      businessDate: requiredBusinessDate(body, "businessDate"),
      reason: requiredString(body, "reason"),
      lines: rows.map((row) => { const r = row as Record<string, unknown>; return { billLineId: requiredString(r, "billLineId"), quantity: decimal(r.quantity) }; }),
      returnId: optionalString(body, "returnId"),
      createdBy: auth?.userId,
    };
    const key = idempotencyKey(request);
    const operation = `bill.return:${id}`;
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, operation, key, body, () => {
        const returned = workspace.services.purchasing.recordPurchaseReturn(input);
        return { returned: jsonSafe(returned) };
      });
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay(operation, key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
