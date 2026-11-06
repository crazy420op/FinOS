import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { expectedVersion, jsonBody, money, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";

export async function GET(request: Request) {
  try {
    const { businessId, auth } = await requireApiOrSession(request, "reports.view", { mutation: false });
    const snapshot = buildUiSnapshot(await loadWorkspace(businessId), auth?.view.business ?? { id: businessId, name: businessId, legalName: businessId });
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
    if (!Array.isArray(rows) || rows.length < 2) throw new Error("A manual journal needs at least two lines");
    const outcome = await runCommand(businessId, expectedVersion(request, body), (workspace) => {
      const journal = workspace.services.ledger.postAdjustment({
        businessId,
        effectiveDate: requiredString(body, "effectiveDate"),
        description: requiredString(body, "description"),
        reason: requiredString(body, "reason"),
        createdBy: auth?.userId,
        lines: rows.map((row) => {
          const r = row as Record<string, unknown>;
          return { account: requiredString(r, "account"), debit: money(r.debit ?? "0.00"), credit: money(r.credit ?? "0.00"), partyId: typeof r.partyId === "string" ? r.partyId : undefined };
        }),
      });
      return { journalId: journal.id };
    });
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) {
    return setCors(handleApiError(error));
  }
}
