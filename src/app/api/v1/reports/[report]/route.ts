import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { businessDate, jsonSafe, requiredString } from "@/lib/server/commands";
import { loadWorkspace } from "@/lib/server/workspace";

export async function GET(request: Request, { params }: { params: Promise<{ report: string }> }) {
  try {
    const { businessId } = await requireApiOrSession(request, "reports.view", { mutation: false }); const { report } = await params; const url = new URL(request.url); const today = new Date(); const from = businessDate(url.searchParams.get("from") ?? `${today.getUTCFullYear() - (today.getUTCMonth() < 3 ? 1 : 0)}-04-01`, "from"); const to = businessDate(url.searchParams.get("to") ?? today.toISOString().slice(0, 10), "to"); const workspace = await loadWorkspace(businessId);
    let result: unknown;
    switch (report) {
      case "trial-balance": result = workspace.services.reports.trialBalance(businessId, to); break;
      case "profit-loss": result = workspace.services.reports.incomeStatement(businessId, from, to); break;
      case "balance-sheet": result = workspace.services.reports.balanceSheet(businessId, to); break;
      case "ar-aging": result = workspace.services.reports.arAging(businessId, to); break;
      case "ap-aging": result = workspace.services.reports.apAging(businessId, to); break;
      case "stock": result = workspace.services.reports.stockReport(businessId); break;
      case "exceptions": result = workspace.services.reports.reconciliationExceptions(businessId, to); break;
      case "general-ledger": result = workspace.services.reports.generalLedger(businessId, requiredString(Object.fromEntries(url.searchParams), "account"), from, to); break;
      case "party-statement": result = workspace.services.reports.partyStatement(businessId, requiredString(Object.fromEntries(url.searchParams), "partyId"), to); break;
      case "cash-bank-book": result = workspace.services.reports.cashBankBook(businessId, from, to); break;
      default: return setCors(new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: `Unknown report ${report}` } }), { status: 404, headers: { "Content-Type": "application/json" } }));
    }
    return setCors(apiOk(jsonSafe(result), { businessId, from, to }));
  } catch (error) { return setCors(handleApiError(error)); }
}
