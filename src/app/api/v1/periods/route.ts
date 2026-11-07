import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { jsonBody, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) { try { const { businessId, auth } = await requireApiOrSession(request, "reports.view", { mutation: false }); const workspace = await loadWorkspace(businessId); return setCors(apiOk(workspace.store.listPeriods(businessId), { businessId })); } catch (error) { return setCors(handleApiError(error)); } }
export async function POST(request: Request) { try { const { businessId } = await requireApiOrSession(request, "periods.manage"); const body = await jsonBody(request); const outcome = await runCommand(businessId, requiredExpectedVersion(request, body), (workspace) => ({ period: workspace.services.ledger.openPeriod(businessId, requiredString(body, "periodKey"), requiredString(body, "financialYear")) })); return setCors(apiOk(outcome.result, { version: outcome.version.toString() })); } catch (error) { return setCors(handleApiError(error)); } }
