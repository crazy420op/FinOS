import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { InputError, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, money, optionalString, requiredBusinessDate, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) {
  try {
    const { businessId, business } = await requireApiOrSession(request, "reports.view", { mutation: false });
    const snapshot = buildUiSnapshot(await loadWorkspace(businessId), business);
    return setCors(apiOk(snapshot.journals, { count: snapshot.journals.length }));
  } catch (error) {
    return setCors(handleApiError(error));
  }
}

export async function POST(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "journals.manage");
    const body = await jsonBody(request);
    const rows = body.lines;
    if (!Array.isArray(rows) || rows.length < 2) throw new InputError("A manual journal needs at least two lines");
    const effectiveDate = requiredBusinessDate(body, "effectiveDate");
    const description = requiredString(body, "description");
    const reason = requiredString(body, "reason");
    const lines = rows.map((row) => {
      const r = row as Record<string, unknown>;
      return { account: requiredString(r, "account"), debit: money(r.debit ?? "0.00"), credit: money(r.credit ?? "0.00"), partyId: optionalString(r, "partyId") };
    });
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "journal.post", key, body, () => {
        const journal = workspace.services.ledger.postAdjustment({
          businessId,
          effectiveDate,
          description,
          reason,
          createdBy: auth?.userId,
          lines,
        });
        return { journalId: journal.id };
      });
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("journal.post", key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) {
    return setCors(handleApiError(error));
  }
}
