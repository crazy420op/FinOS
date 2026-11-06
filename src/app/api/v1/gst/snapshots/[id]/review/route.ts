import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../../_lib";
import { expectedVersion, jsonBody } from "@/lib/server/commands";
import { jsonSafe } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) { try { const { businessId, auth } = await requireApiOrSession(request, "gst.prepare"); const { id } = await params; const body = await request.json().catch(() => ({})) as Record<string, unknown>; const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => ({ snapshot: workspace.services.gst.reviewSnapshot(businessId, id, auth?.userId ?? "system") })); return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() })); } catch (error) { return setCors(handleApiError(error)); } }
