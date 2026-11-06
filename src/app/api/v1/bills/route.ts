import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { decimal, expectedVersion, idempotencyKey, jsonBody, money, optionalString, requestHash, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
import { newId } from "@finos/domain";

function billLine(row: Record<string, unknown>) { return { id: typeof row.id === "string" ? row.id : newId("bill-line"), itemId: typeof row.itemId === "string" ? row.itemId : undefined, taxCategoryId: typeof row.taxCategoryId === "string" ? row.taxCategoryId : undefined, description: requiredString(row, "description"), hsn: requiredString(row, "hsn"), quantity: decimal(row.quantity), unitPrice: decimal(row.unitPrice), discountRate: decimal(row.discountRate ?? "0") }; }
export async function GET(request: Request) { try { const { businessId, auth } = await requireApiOrSession(request, "purchases.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return setCors(apiOk(snapshot.bills, { count: snapshot.bills.length })); } catch (error) { return setCors(handleApiError(error)); } }
export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "purchases.post"); const body = await jsonBody(request); const rows = body.lines; if (!Array.isArray(rows) || !rows.length) throw new Error("lines must contain at least one bill line"); const key = idempotencyKey(request);
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => {
      const execute = () => { const bill = workspace.services.purchasing.postBill({ businessId, billId: typeof body.billId === "string" ? body.billId : undefined, supplierPartyId: requiredString(body, "supplierPartyId"), supplierRef: optionalString(body, "supplierRef"), billDate: requiredString(body, "billDate"), dueDate: optionalString(body, "dueDate"), supplyType: typeof body.supplyType === "string" ? body.supplyType.toUpperCase() as "INTRASTATE" | "INTERSTATE" : undefined, lines: rows.map((row) => billLine(row as Record<string, unknown>)), createdBy: auth?.userId }); return { billId: bill.id }; };
      const result = key ? workspace.services.idempotency.run(businessId, "bill.post", key, requestHash(body), execute) : { result: execute(), replayed: false }; const snapshot = buildUiSnapshot(workspace, auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return { ...result, bill: snapshot.bills.find((bill) => bill.id === result.result.billId) };
    });
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
