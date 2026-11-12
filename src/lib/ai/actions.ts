import { getCatalogEntry, isCatalogActionId } from "@/lib/copilot/catalog";
import { canExecuteAction } from "@/lib/copilot/permissions";
import { checkActionPeriod } from "@/lib/copilot/lockedPeriod";
import type { CopilotAction, CopilotContext } from "@/lib/copilot/types";
import type { ModuleKey } from "@/lib/types";
import type { AssistantReportKind } from "./types";

/** Rebuild the complete action from the closed catalog. Supplied payloads never execute. */
export function canonicalAssistantAction(action: CopilotAction, context: CopilotContext): CopilotAction | null {
  if (!isCatalogActionId(action.id) || !canExecuteAction(context.permissions, action.id) || !checkActionPeriod(context, action.id).allowed) return null;
  const entry = getCatalogEntry(action.id)!;
  let filter: CopilotAction["filter"];
  switch (entry.id) {
    case "filter.invoices.overdue": filter = { kind: "invoices", collectionState: "overdue" }; break;
    case "filter.invoices.unpaid": filter = { kind: "invoices", collectionState: "unpaid" }; break;
    case "filter.parties.customers": filter = { kind: "parties", partyType: "customer" }; break;
    case "filter.items.lowStock": filter = { kind: "items", lowStockOnly: true }; break;
  }
  return { id: entry.id, kind: entry.kind, targetModule: entry.targetModule, trigger: entry.trigger, filter };
}

export function reportForAction(id: string): AssistantReportKind | null {
  switch (id) {
    case "explain.ledgerBalance": return "ledger";
    case "explain.outstanding": return "receivables";
    case "explain.tax": case "explain.gst": return "tax";
    case "explain.lockedPeriod": return "period";
    default: return null;
  }
}

export function suggestionsForModule(module: ModuleKey | null): string[] {
  switch (module) {
    case "sales": return ["Show overdue invoices", "Show unpaid invoices", "Explain outstanding", "Create a new invoice"];
    case "purchases": return ["Open purchases", "Create a new bill", "Open reports"];
    case "inventory": return ["Show low stock items", "Open inventory", "Create a new item"];
    case "parties": return ["Show customers", "Explain outstanding", "Open collections"];
    case "collections": return ["Explain outstanding", "Show overdue invoices", "Record receipt"];
    case "accounting": return ["Explain ledger balance", "Why is period locked", "Open reports"];
    case "gst": return ["Explain tax", "Open GST reports", "Why is period locked"];
    case "reports": return ["Explain ledger balance", "Explain outstanding", "Explain tax"];
    default: return ["Show overdue invoices", "Explain outstanding", "Explain ledger balance", "Open GST reports"];
  }
}
