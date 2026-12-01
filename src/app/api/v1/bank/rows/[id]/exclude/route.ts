import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../../_lib";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "bank.reconcile");
    const { id } = await params;
    const body = await jsonBody(request);
    const reason = requiredString(body, "reason");
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const operation = `bank.row.exclude:${id}`;
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, operation, key, body, () => ({
        row: workspace.services.banking.exclude(businessId, id, reason, auth?.userId),
      }));
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay(operation, key, body));
    return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
