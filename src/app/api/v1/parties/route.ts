import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { expectedVersion, jsonBody, optionalString, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) { try { const { businessId, auth } = await requireApiOrSession(request, "sales.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return setCors(apiOk(snapshot.parties, { count: snapshot.parties.length })); } catch (error) { return setCors(handleApiError(error)); } }
export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "parties.manage"); const body = await jsonBody(request); const addresses = Array.isArray(body.addresses) ? body.addresses.map((row) => { const r = row as Record<string, unknown>; return { line1: requiredString(r, "line1"), line2: optionalString(r, "line2"), city: requiredString(r, "city"), stateCode: requiredString(r, "stateCode"), pincode: requiredString(r, "pincode") }; }) : [{ line1: requiredString(body, "address"), city: requiredString(body, "city"), stateCode: requiredString(body, "stateCode"), pincode: requiredString(body, "pincode") }];
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => { const party = workspace.services.parties.create({ businessId, name: requiredString(body, "name"), gstin: optionalString(body, "gstin"), kind: requiredString(body, "kind").toUpperCase() as "CUSTOMER" | "SUPPLIER" | "BOTH", addresses, terms: optionalString(body, "terms") }, requiredString(body, "businessDate")); return { partyId: party.id }; });
    const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId }); return setCors(apiOk({ party: snapshot.parties.find((party) => party.id === outcome.result.partyId) }, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
