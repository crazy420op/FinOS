import { apiError, apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { loadWorkspace } from "@/lib/server/workspace";
import { buildUiSnapshot } from "@/lib/server/uiSnapshot";
import { authPool } from "@/lib/server/authDb";
import { attachInvoiceIrns } from "@/lib/server/invoiceIrns";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    // /state intentionally returns the full workspace snapshot to any
    // authenticated business member: it drives the whole app shell (which
    // modules are visible, business defaults, CSRF pairing), so every role in
    // the matrix — including STAFF — legitimately needs it. Per-module
    // endpoints enforce their own finer permissions (sales.view, bank.view,
    // periods.manage, ...) on top of this baseline, and dashboard.view is the
    // minimum permission shared by every role.
    const { businessId, business } = await requireApiOrSession(request, "dashboard.view", { mutation: false });
    const workspace = await loadWorkspace(businessId);
    const snapshot = buildUiSnapshot(workspace, business);
    snapshot.appState = (await authPool().query("SELECT payload FROM finos.app_settings WHERE business_id = $1", [businessId])).rows[0]?.payload ?? {};
    await attachInvoiceIrns(snapshot, businessId);
    return setCors(apiOk(snapshot, { version: workspace.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
export async function PUT() { return setCors(apiError(405, "METHOD_NOT_ALLOWED", "Whole-state replacement was removed; use a domain command endpoint.")); }
export async function OPTIONS() { return setCors(new Response(null, { status: 204 })); }
