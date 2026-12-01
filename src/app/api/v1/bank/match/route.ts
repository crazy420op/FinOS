import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "bank.view", { mutation: false });
    const url = new URL(request.url);
    return setCors(apiOk(jsonSafe((await loadWorkspace(businessId)).services.banking.suggestions(businessId, url.searchParams.get("importId") ?? undefined))));
  } catch (error) { return setCors(handleApiError(error)); }
}

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "bank.reconcile");
    const body = await jsonBody(request);
    const rowId = requiredString(body, "rowId");
    const targetType = requiredString(body, "targetType").toUpperCase() as "RECEIPT" | "SETTLEMENT" | "BILL_PAYMENT" | "JOURNAL";
    const targetId = requiredString(body, "targetId");
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "bank.match", key, body, () => ({
        row: workspace.services.banking.match(businessId, rowId, targetType, targetId, auth?.userId),
      }));
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("bank.match", key, body));
    return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
