import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, requiredBusinessDate, requiredEnum, requiredExpectedVersion } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
export async function GET(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "gst.view", { mutation: false });
    const url = new URL(request.url);
    return setCors(apiOk(jsonSafe((await loadWorkspace(businessId)).services.gst.listSnapshots(businessId, url.searchParams.get("period") ?? undefined))));
  } catch (error) { return setCors(handleApiError(error)); }
}
export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "gst.prepare");
    const body = await jsonBody(request);
    const input = { businessId, kind: requiredEnum(body, "kind", ["GSTR1", "GSTR3B"] as const), from: requiredBusinessDate(body, "from"), to: requiredBusinessDate(body, "to"), generatedBy: auth?.userId, review: body.review === true };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "gst.snapshot.create", key, body, () => ({ snapshot: workspace.services.gst.createSnapshot(input) }));
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("gst.snapshot.create", key, body));
    return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
