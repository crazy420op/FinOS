import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
import { decimal, expectedVersion, idempotencyKey, jsonBody, optionalString, requestHash, requiredString } from "@/lib/server/commands";
import { newId } from "@finos/domain";
import { attachInvoiceIrns } from "@/lib/server/invoiceIrns";

function lineInput(row: Record<string, unknown>, index: number) {
  return { id: typeof row.id === "string" ? row.id : newId("line"), itemId: typeof row.itemId === "string" ? row.itemId : undefined, taxCategoryId: typeof row.taxCategoryId === "string" ? row.taxCategoryId : undefined, description: requiredString(row, "description"), hsn: requiredString(row, "hsn"), quantity: decimal(row.quantity), unit: requiredString(row, "unit"), unitPrice: decimal(row.unitPrice), discountRate: decimal(row.discountRate ?? "0") };
}
function snapshotInvoice(businessId: string, auth: { view: { business: { id: string; name: string; legalName: string } } } | undefined, workspace: Awaited<ReturnType<typeof loadWorkspace>>, id: string) {
  const snapshot = buildUiSnapshot(workspace, auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId });
  return snapshot.invoices.find((invoice) => invoice.id === id || invoice.number === id);
}

export async function GET(request: Request) {
  try { const { businessId, auth } = await requireApiOrSession(request, "sales.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); await attachInvoiceIrns(snapshot, businessId); return setCors(apiOk(snapshot.invoices, { count: snapshot.invoices.length })); }
  catch (error) { return setCors(handleApiError(error)); }
}

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "sales.post");
    const body = await jsonBody(request); const rows = body.lines;
    if (!Array.isArray(rows) || rows.length === 0) throw new Error("lines must contain at least one invoice line");
    const input = { businessId, buyerPartyId: typeof body.buyerPartyId === "string" ? body.buyerPartyId : requiredString(body, "partyId"), invoiceDate: requiredString(body, "invoiceDate"), dueDate: optionalString(body, "dueDate"), placeOfSupply: requiredString(body, "placeOfSupply"), supplyType: requiredString(body, "supplyType") as "INTRASTATE" | "INTERSTATE", notes: optionalString(body, "notes"), lines: rows.map((row, i) => lineInput(row as Record<string, unknown>, i)), createdBy: auth?.userId };
    const key = idempotencyKey(request);
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => {
      const execute = () => { const draft = workspace.services.sales.createDraft(input); workspace.services.sales.validateDraft(businessId, draft.id); const posted = workspace.services.sales.post(businessId, draft.id, auth?.userId); return { invoiceId: posted.id }; };
      const result = key ? workspace.services.idempotency.run(businessId, "invoice.post", key, requestHash(body), execute) : { result: execute(), replayed: false };
      return { ...result, invoice: snapshotInvoice(businessId, auth, workspace, result.result.invoiceId) };
    });
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
