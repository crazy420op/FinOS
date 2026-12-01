import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "bank.reconcile");
    const body = await jsonBody(request);
    const input = {
      businessId,
      name: requiredString(body, "name"),
      ledgerAccountCode: requiredString(body, "ledgerAccountCode"),
      accountNumberMasked: requiredString(body, "accountNumberMasked"),
      ifsc: requiredString(body, "ifsc"),
    };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "bank.account.create", key, body, () => ({
        account: workspace.services.banking.createBankAccount(input),
      }));
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("bank.account.create", key, body));
    return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
