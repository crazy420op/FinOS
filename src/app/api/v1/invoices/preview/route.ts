import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { loadWorkspace } from "@/lib/server/workspace";
import { InputError, decimal, jsonBody, optionalString, requiredBusinessDate, requiredEnum, requiredString } from "@/lib/server/commands";

export async function POST(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "sales.draft");
    const body = await jsonBody(request);
    const rows = body.lines;
    if (!Array.isArray(rows) || rows.length === 0) throw new InputError("lines must contain at least one invoice line");
    const supplyType = requiredEnum(body, "supplyType", ["INTRASTATE", "INTERSTATE"] as const);
    const invoiceDate = requiredBusinessDate(body, "invoiceDate");
    const workspace = await loadWorkspace(businessId);
    const lines = rows.map((row, i) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new InputError("Each invoice line must be an object");
      const r = row as Record<string, unknown>;
      const line = workspace.services.sales.computeLine(businessId, { id: optionalString(r, "id") ?? `preview-${i + 1}`, itemId: optionalString(r, "itemId"), taxCategoryId: optionalString(r, "taxCategoryId"), description: requiredString(r, "description"), hsn: requiredString(r, "hsn"), quantity: decimal(r.quantity), unit: requiredString(r, "unit"), unitPrice: decimal(r.unitPrice), discountRate: decimal(r.discountRate ?? "0") }, supplyType, invoiceDate);
      return { id: line.id, description: line.description, taxablePaise: line.taxableValue.paise.toString(), taxPaise: line.taxAmount.paise.toString(), totalPaise: line.lineTotal.paise.toString(), taxLines: line.taxLines.map((tax) => ({ component: tax.component, amountPaise: tax.amount.paise.toString(), rate: tax.rate.toString() })) };
    });
    return setCors(apiOk({ lines }));
  } catch (error) { return setCors(handleApiError(error)); }
}
