import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, optionalNonNegativeNumber, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) { try { const { businessId, business } = await requireApiOrSession(request, "sales.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), business); return setCors(apiOk(snapshot.items, { count: snapshot.items.length })); } catch (error) { return setCors(handleApiError(error)); } }
export async function POST(request: Request) {
  try {
    const { businessId, business } = await requireApiOrSession(request, "items.manage");
    const body = await jsonBody(request);
    const input = {
      businessId,
      sku: requiredString(body, "sku"),
      name: requiredString(body, "name"),
      hsn: requiredString(body, "hsn"),
      baseUnit: requiredString(body, "baseUnit"),
      taxCategoryId: requiredString(body, "taxCategoryId"),
      reorderLevel: optionalNonNegativeNumber(body, "reorderLevel"),
    };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "item.create", key, body, () => {
        const item = workspace.services.catalogue.createItem(input);
        return { itemId: item.id };
      });
      const snapshot = buildUiSnapshot(workspace, business);
      return { ...res.result, replayed: res.replayed, item: snapshot.items.find((item) => item.id === res.result.itemId) };
    }, idempotencyReplay("item.create", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
