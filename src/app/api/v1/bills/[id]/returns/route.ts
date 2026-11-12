import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { InputError, decimal, expectedVersion, jsonBody, optionalString, requiredString } from "@/lib/server/commands";
import { jsonSafe } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { const { businessId, auth } = await requireApiOrSession(request, "purchases.return"); const { id } = await params; const body = await jsonBody(request); const rows = body.lines; if (!Array.isArray(rows) || !rows.length) throw new InputError("lines must contain at least one return line"); const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => { const returned = workspace.services.purchasing.recordPurchaseReturn({ businessId, billId: id, businessDate: requiredString(body, "businessDate"), reason: requiredString(body, "reason"), lines: rows.map((row) => { const r = row as Record<string, unknown>; return { billLineId: requiredString(r, "billLineId"), quantity: decimal(r.quantity) }; }), returnId: optionalString(body, "returnId"), createdBy: auth?.userId }); return { returned: jsonSafe(returned) }; }); return setCors(apiOk(outcome.result, { version: outcome.version.toString() })); } catch (error) { return setCors(handleApiError(error)); }
}
