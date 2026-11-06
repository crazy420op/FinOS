import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { expectedVersion, jsonBody, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) { try { const { businessId, auth } = await requireApiOrSession(request, "items.manage", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return setCors(apiOk(snapshot.items, { count: snapshot.items.length })); } catch (error) { return setCors(handleApiError(error)); } }
export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "items.manage"); const body = await jsonBody(request);
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => { const item = workspace.services.catalogue.createItem({ businessId, sku: requiredString(body, "sku"), name: requiredString(body, "name"), hsn: requiredString(body, "hsn"), baseUnit: requiredString(body, "baseUnit"), taxCategoryId: requiredString(body, "taxCategoryId") }); return { itemId: item.id }; });
    const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return setCors(apiOk({ item: snapshot.items.find((item) => item.id === outcome.result.itemId) }, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
