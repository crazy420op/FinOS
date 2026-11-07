import { apiError, apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { loadWorkspace } from "@/lib/server/workspace";
import { attachInvoiceIrns } from "@/lib/server/invoiceIrns";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, business } = await requireApiOrSession(request, "sales.view", { mutation: false }); const { id } = await params;
    const snapshot = buildUiSnapshot(await loadWorkspace(businessId), business); await attachInvoiceIrns(snapshot, businessId); const invoice = snapshot.invoices.find((row) => row.id === id || row.number === id);
    if (!invoice) return setCors(apiError(404, "NOT_FOUND", `Invoice ${id} not found`));
    return setCors(apiOk(invoice));
  } catch (error) { return setCors(handleApiError(error)); }
}
