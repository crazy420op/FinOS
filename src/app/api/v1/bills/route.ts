import { apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { InputError, decimal, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, optionalBusinessDate, optionalEnum, optionalString, requiredBusinessDate, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
import { newId } from "@finos/domain";

function billLine(row: Record<string, unknown>) { return { id: optionalString(row, "id") ?? newId("bill-line"), itemId: optionalString(row, "itemId"), taxCategoryId: optionalString(row, "taxCategoryId"), description: requiredString(row, "description"), hsn: requiredString(row, "hsn"), quantity: decimal(row.quantity), unitPrice: decimal(row.unitPrice), discountRate: decimal(row.discountRate ?? "0") }; }
export async function GET(request: Request) { try { const { businessId, business } = await requireApiOrSession(request, "purchases.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), business); return setCors(apiOk(snapshot.bills, { count: snapshot.bills.length })); } catch (error) { return setCors(handleApiError(error)); } }
export function OPTIONS() { return apiOptions(); }

export async function POST(request: Request) {
  try {
    const { businessId, auth, business } = await requireApiOrSession(request, "purchases.post");
    const body = await jsonBody(request);
    const rows = body.lines;
    if (!Array.isArray(rows) || !rows.length) throw new InputError("lines must contain at least one bill line");
    const input = {
      businessId,
      billId: optionalString(body, "billId"),
      supplierPartyId: requiredString(body, "supplierPartyId"),
      supplierRef: optionalString(body, "supplierRef"),
      billDate: requiredBusinessDate(body, "billDate"),
      dueDate: optionalBusinessDate(body, "dueDate"),
      supplyType: optionalEnum(body, "supplyType", ["INTRASTATE", "INTERSTATE"] as const),
      lines: rows.map((row) => billLine(row as Record<string, unknown>)),
      createdBy: auth?.userId,
    };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const execute = () => { const bill = workspace.services.purchasing.postBill(input); return { billId: bill.id }; };
      const result = executeIdempotent(workspace, businessId, "bill.post", key, body, execute);
      const snapshot = buildUiSnapshot(workspace, business);
      return { ...result.result, replayed: result.replayed, bill: snapshot.bills.find((bill) => bill.id === result.result.billId) };
    }, idempotencyReplay("bill.post", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
