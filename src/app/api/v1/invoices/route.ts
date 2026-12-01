import { apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
import { InputError, decimal, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, optionalBusinessDate, optionalString, requiredBusinessDate, requiredEnum, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { newId } from "@finos/domain";
import { attachInvoiceIrns } from "@/lib/server/invoiceIrns";
import type { BusinessView } from "@/lib/server/auth";

function lineInput(row: Record<string, unknown>) {
  return { id: optionalString(row, "id") ?? newId("line"), itemId: optionalString(row, "itemId"), taxCategoryId: optionalString(row, "taxCategoryId"), description: requiredString(row, "description"), hsn: requiredString(row, "hsn"), quantity: decimal(row.quantity), unit: requiredString(row, "unit"), unitPrice: decimal(row.unitPrice), discountRate: decimal(row.discountRate ?? "0") };
}
function snapshotInvoice(business: BusinessView, workspace: Awaited<ReturnType<typeof loadWorkspace>>, id: string) {
  const snapshot = buildUiSnapshot(workspace, business);
  return snapshot.invoices.find((invoice) => invoice.id === id || invoice.number === id);
}

export async function GET(request: Request) {
  try { const { businessId, business } = await requireApiOrSession(request, "sales.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), business); await attachInvoiceIrns(snapshot, businessId); return setCors(apiOk(snapshot.invoices, { count: snapshot.invoices.length })); }
  catch (error) { return setCors(handleApiError(error)); }
}

export function OPTIONS() { return apiOptions(); }

export async function POST(request: Request) {
  try {
    const { businessId, auth, business } = await requireApiOrSession(request, "sales.post");
    const body = await jsonBody(request);
    const rows = body.lines;
    if (!Array.isArray(rows) || rows.length === 0) throw new InputError("lines must contain at least one invoice line");
    const input = { businessId, buyerPartyId: optionalString(body, "buyerPartyId") ?? requiredString(body, "partyId"), invoiceDate: requiredBusinessDate(body, "invoiceDate"), dueDate: optionalBusinessDate(body, "dueDate"), placeOfSupply: requiredString(body, "placeOfSupply"), supplyType: requiredEnum(body, "supplyType", ["INTRASTATE", "INTERSTATE"] as const), notes: optionalString(body, "notes"), lines: rows.map((row) => lineInput(row as Record<string, unknown>)), createdBy: auth?.userId };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const execute = () => { const draft = workspace.services.sales.createDraft(input); workspace.services.sales.validateDraft(businessId, draft.id); const posted = workspace.services.sales.post(businessId, draft.id, auth?.userId); return { invoiceId: posted.id }; };
      const result = executeIdempotent(workspace, businessId, "invoice.post", key, body, execute);
      return { ...result.result, replayed: result.replayed, invoice: snapshotInvoice(business, workspace, result.result.invoiceId) };
    }, idempotencyReplay("invoice.post", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
