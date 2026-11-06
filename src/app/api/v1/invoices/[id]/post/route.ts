import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { expectedVersion, jsonBody } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "sales.post"); const { id } = await params; const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => { const invoice = workspace.services.sales.post(businessId, id, auth?.userId); const snapshot = buildUiSnapshot(workspace, auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return { invoice: snapshot.invoices.find((row) => row.id === invoice.id || row.number === invoice.number) }; });
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
