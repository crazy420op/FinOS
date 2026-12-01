import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, optionalNonNegativeNumber, optionalString, requiredBusinessDate, requiredEnum, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) { try { const { businessId, business } = await requireApiOrSession(request, "sales.view", { mutation: false }); const snapshot = buildUiSnapshot(await loadWorkspace(businessId), business); return setCors(apiOk(snapshot.parties, { count: snapshot.parties.length })); } catch (error) { return setCors(handleApiError(error)); } }
export async function POST(request: Request) {
  try {
    const { businessId, business } = await requireApiOrSession(request, "parties.manage");
    const body = await jsonBody(request);
    const addresses = Array.isArray(body.addresses)
      ? body.addresses.map((row) => { const r = row as Record<string, unknown>; return { line1: requiredString(r, "line1"), line2: optionalString(r, "line2"), city: requiredString(r, "city"), stateCode: requiredString(r, "stateCode"), pincode: requiredString(r, "pincode") }; })
      : [{ line1: requiredString(body, "address"), city: requiredString(body, "city"), stateCode: requiredString(body, "stateCode"), pincode: requiredString(body, "pincode") }];
    const businessDate = requiredBusinessDate(body, "businessDate");
    const input = {
      businessId,
      name: requiredString(body, "name"),
      gstin: optionalString(body, "gstin"),
      phone: optionalString(body, "phone"),
      email: optionalString(body, "email"),
      kind: requiredEnum(body, "kind", ["CUSTOMER", "SUPPLIER", "BOTH"] as const),
      addresses,
      terms: optionalString(body, "terms"),
      creditDays: optionalNonNegativeNumber(body, "creditDays"),
    };
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "party.create", key, body, () => {
        const party = workspace.services.parties.create(input, businessDate);
        return { partyId: party.id };
      });
      const snapshot = buildUiSnapshot(workspace, business);
      return { ...res.result, replayed: res.replayed, party: snapshot.parties.find((party) => party.id === res.result.partyId) };
    }, idempotencyReplay("party.create", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
