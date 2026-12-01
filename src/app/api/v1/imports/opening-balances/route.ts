import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { InputError, decimal, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, money, requiredBusinessDate, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "imports.view", { mutation: false });
    const workspace = await loadWorkspace(businessId);
    return setCors(apiOk(jsonSafe({ posted: workspace.store.hasOpeningBalances(businessId), items: workspace.store.listOpeningItems(businessId) })));
  } catch (error) { return setCors(handleApiError(error)); }
}

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "imports.commit");
    const body = await jsonBody(request);
    const tb = body.trialBalance;
    if (!Array.isArray(tb)) throw new InputError("trialBalance is required");
    const trialBalance = tb.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new InputError("Each trial-balance row must be an object");
      const r = row as Record<string, unknown>;
      return { account: requiredString(r, "account"), debit: money(r.debit ?? "0.00"), credit: money(r.credit ?? "0.00") };
    });
    const openingStock = Array.isArray(body.openingStock)
      ? body.openingStock.map((row) => {
        const r = row as Record<string, unknown>;
        return { itemId: requiredString(r, "itemId"), locationId: requiredString(r, "locationId"), quantity: decimal(r.quantity), value: money(r.value) };
      })
      : [];
    const openReceivables = Array.isArray(body.openReceivables)
      ? body.openReceivables.map((row) => {
        const r = row as Record<string, unknown>;
        return { partyId: requiredString(r, "partyId"), reference: requiredString(r, "reference"), amount: money(r.amount), dueDate: requiredBusinessDate(r, "dueDate") };
      })
      : [];
    const openPayables = Array.isArray(body.openPayables)
      ? body.openPayables.map((row) => {
        const r = row as Record<string, unknown>;
        return { supplierId: requiredString(r, "supplierId"), reference: requiredString(r, "reference"), amount: money(r.amount), dueDate: requiredBusinessDate(r, "dueDate") };
      })
      : [];
    const input = { businessId, cutoffDate: requiredBusinessDate(body, "cutoffDate"), trialBalance, openingStock, openReceivables, openPayables };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "imports.opening-balances", key, body, () => workspace.services.migration.postOpeningBalances(input, auth?.userId));
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("imports.opening-balances", key, body));
    return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
