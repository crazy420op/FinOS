import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
import { expectedVersion, idempotencyKey, jsonBody, money, requestHash, requiredString } from "@/lib/server/commands";

export async function GET(request: Request) {
  try { const { businessId, auth } = await requireApiOrSession(request, "collect.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return setCors(apiOk(snapshot.receipts, { count: snapshot.receipts.length })); }
  catch (error) { return setCors(handleApiError(error)); }
}

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "collect.record"); const body = await jsonBody(request); const key = idempotencyKey(request);
    const amount = money(body.amount); const method = requiredString(body, "method").toUpperCase() as "UPI" | "BANK_TRANSFER" | "CASH" | "CARD" | "OTHER";
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => {
      const execute = () => { const receipt = workspace.services.payments.recordReceipt({ businessId, amount, method, businessDate: requiredString(body, "businessDate"), partyId: typeof body.partyId === "string" ? body.partyId : undefined, providerAccountId: typeof body.providerAccountId === "string" ? body.providerAccountId : undefined, providerPaymentId: typeof body.providerPaymentId === "string" ? body.providerPaymentId : undefined, receiptId: typeof body.receiptId === "string" ? body.receiptId : undefined, createdBy: auth?.userId });
        if (Array.isArray(body.allocations) && body.allocations.length) workspace.services.payments.allocate(businessId, receipt.id, body.allocations.map((entry) => { const row = entry as Record<string, unknown>; return { targetType: "INVOICE" as const, targetId: requiredString(row, "invoiceId"), amount: money(row.amount) }; }), requiredString(body, "businessDate"), auth?.userId);
        return { receiptId: receipt.id }; };
      const result = key ? workspace.services.idempotency.run(businessId, "receipt.record", key, requestHash(body), execute) : { result: execute(), replayed: false };
      const snapshot = buildUiSnapshot(workspace, auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId });
      return { ...result, receipt: snapshot.receipts.find((receipt) => receipt.id === result.result.receiptId) };
    });
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
