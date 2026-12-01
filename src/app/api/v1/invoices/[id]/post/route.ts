import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, requiredExpectedVersion } from "@/lib/server/commands";
import { runCommand } from "@/lib/server/workspace";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, auth, business } = await requireApiOrSession(request, "sales.post");
    const { id } = await params;
    const body = await jsonBody(request, { allowEmpty: true });
    const key = idempotencyKey(request);
    const operation = `invoice.post:${id}`;
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, operation, key, body, () => {
        const invoice = workspace.services.sales.post(businessId, id, auth?.userId);
        return { invoiceId: invoice.id, invoiceNumber: invoice.number };
      });
      const snapshot = buildUiSnapshot(workspace, business);
      return {
        ...res,
        invoice: snapshot.invoices.find((row) => row.id === res.result.invoiceId || row.number === res.result.invoiceNumber),
      };
    }, idempotencyReplay(operation, key, body));
    return setCors(apiOk(outcome.result, { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
