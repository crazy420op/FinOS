import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { expectedVersion, jsonBody, money, optionalString, requiredString } from "@/lib/server/commands";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { const { businessId, auth } = await requireApiOrSession(request, "purchases.pay"); const { id } = await params; const body = await jsonBody(request); const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => { const payment = workspace.services.purchasing.recordBillPayment({ businessId, billId: id, amount: money(body.amount), businessDate: requiredString(body, "businessDate"), method: typeof body.method === "string" ? body.method.toUpperCase() as "BANK_TRANSFER" | "UPI" | "CASH" | "OTHER" : undefined, bankAccountCode: optionalString(body, "bankAccountCode"), reference: optionalString(body, "reference"), paymentId: optionalString(body, "paymentId"), createdBy: auth?.userId }); const snapshot = buildUiSnapshot(workspace, auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return { payment: snapshot.payments.find((row) => row.id === payment.id) }; }); return setCors(apiOk(outcome.result, { version: outcome.version.toString() })); } catch (error) { return setCors(handleApiError(error)); }
}
