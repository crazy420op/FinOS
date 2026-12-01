import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../../_lib";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, requiredExpectedVersion } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "gst.prepare");
    const { id } = await params;
    const body = await jsonBody(request, { allowEmpty: true });
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const operation = `gst.snapshot.review:${id}`;
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, operation, key, body, () => ({ snapshot: workspace.services.gst.reviewSnapshot(businessId, id, auth?.userId ?? "system") }));
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay(operation, key, body));
    return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
