import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { jsonBody, requiredString } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";
export async function POST(request: Request, { params }: { params: Promise<{ periodKey: string }> }) { try { const { businessId, auth } = await requireApiOrSession(request, "periods.manage"); const { periodKey } = await params; const body = await jsonBody(request); const outcome = await runCommand(businessId, null, (workspace) => ({ period: workspace.services.ledger.closePeriod(businessId, periodKey, requiredString(body, "reason"), auth?.userId) })); return setCors(apiOk(outcome.result, { version: outcome.version.toString() })); } catch (error) { return setCors(handleApiError(error)); } }
