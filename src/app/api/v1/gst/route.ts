import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { InputError, businessDate, jsonSafe } from "@/lib/server/commands";
import { loadWorkspace } from "@/lib/server/workspace";
import { financialYearOf } from "@finos/domain";
export async function GET(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "gst.view", { mutation: false });
    const url = new URL(request.url);
    const to = businessDate(url.searchParams.get("to") ?? new Date().toISOString().slice(0, 10), "to");
    const from = businessDate(url.searchParams.get("from") ?? financialYearOf(to).start, "from");
    const kind = (url.searchParams.get("kind") ?? "gstr3b").toLowerCase();
    if (!["gstr1", "purchase", "gstr3b"].includes(kind)) throw new InputError("kind must be gstr1, purchase, or gstr3b");
    const workspace = await loadWorkspace(businessId);
    const result = kind === "gstr1" ? workspace.services.gst.gstr1(businessId, from, to) : kind === "purchase" ? workspace.services.gst.purchaseRegister(businessId, from, to) : workspace.services.gst.gstr3b(businessId, from, to);
    return setCors(apiOk(jsonSafe(result), { from, to }));
  } catch (error) { return setCors(handleApiError(error)); }
}
