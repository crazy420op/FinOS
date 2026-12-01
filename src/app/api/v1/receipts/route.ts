import { apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, money, optionalString, requiredBusinessDate, requiredEnum, requiredExpectedVersion, requiredString } from "@/lib/server/commands";

export async function GET(request: Request) {
  try { const { businessId, business } = await requireApiOrSession(request, "collect.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), business); return setCors(apiOk(snapshot.receipts, { count: snapshot.receipts.length })); }
  catch (error) { return setCors(handleApiError(error)); }
}

export function OPTIONS() { return apiOptions(); }

export async function POST(request: Request) {
  try {
    const { businessId, auth, business } = await requireApiOrSession(request, "collect.record");
    const body = await jsonBody(request);
    const key = idempotencyKey(request);
    const amount = money(body.amount);
    const method = requiredEnum(body, "method", ["UPI", "BANK_TRANSFER", "CASH", "CARD", "OTHER"] as const);
    const businessDate = requiredBusinessDate(body, "businessDate");
    const allocations = Array.isArray(body.allocations) && body.allocations.length
      ? body.allocations.map((entry) => { const row = entry as Record<string, unknown>; return { targetType: "INVOICE" as const, targetId: requiredString(row, "invoiceId"), amount: money(row.amount) }; })
      : undefined;
    const receiptInput = { businessId, amount, method, businessDate, partyId: optionalString(body, "partyId"), providerAccountId: optionalString(body, "providerAccountId"), providerPaymentId: optionalString(body, "providerPaymentId"), receiptId: optionalString(body, "receiptId"), createdBy: auth?.userId };
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const execute = () => {
        const receipt = workspace.services.payments.recordReceipt(receiptInput);
        if (allocations) workspace.services.payments.allocate(businessId, receipt.id, allocations, businessDate, auth?.userId);
        return { receiptId: receipt.id };
      };
      const result = executeIdempotent(workspace, businessId, "receipt.record", key, body, execute);
      const snapshot = buildUiSnapshot(workspace, business);
      return { ...result.result, replayed: result.replayed, receipt: snapshot.receipts.find((receipt) => receipt.id === result.result.receiptId) };
    }, idempotencyReplay("receipt.record", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
