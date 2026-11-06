import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { decimal, expectedVersion, jsonBody, jsonSafe, requiredString } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { const { businessId, auth } = await requireApiOrSession(request, "sales.credit"); const { id } = await params; const body = await jsonBody(request); const rows = body.lines; if (!Array.isArray(rows) || !rows.length) throw new Error("lines must contain at least one credit-note line"); const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => { const note = workspace.services.sales.recordCreditNote({ businessId, invoiceId: id, businessDate: requiredString(body, "businessDate"), reason: requiredString(body, "reason"), lines: rows.map((row) => { const r = row as Record<string, unknown>; return { invoiceLineId: requiredString(r, "invoiceLineId"), quantity: decimal(r.quantity) }; }), creditNoteId: typeof body.creditNoteId === "string" ? body.creditNoteId : undefined, createdBy: auth?.userId }); return { creditNote: jsonSafe(note) }; }); return setCors(apiOk(outcome.result, { version: outcome.version.toString() })); } catch (error) { return setCors(handleApiError(error)); }
}
