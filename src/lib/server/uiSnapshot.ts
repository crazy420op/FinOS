import { accountingPeriodOf, kolkataToday, parseBusinessDate } from "@finos/domain";
import type { BusinessView } from "./auth";
import type { Workspace } from "./workspace";
import type { PersistedPayload } from "@/lib/store";

const paise = (value: { paise: bigint } | undefined): number => Number(value?.paise ?? BigInt(0));
const iso = (value: string | undefined): string => value?.slice(0, 10) ?? "";

export function buildUiSnapshot(workspace: Workspace, business: BusinessView): PersistedPayload {
  const state = workspace.store.snapshot();
  const todayIso = kolkataToday();
  const { year, month } = parseBusinessDate(todayIso);
  const fyStart = business.financialYearStartMonth ?? 4;
  const fyYear = year - (month < fyStart ? 1 : 0);
  const partyById = new Map(state.parties.map((p) => [p.id, p]));

  // 1. Pre-index active intrastate tax rules per category (preserving effective dates and stable tie)
  const activeTaxRateByCategory = new Map<string, number>();
  const bestTaxRuleByCategory = new Map<string, { effectiveFrom: string; components: typeof state.taxRules[0]["components"] }>();
  for (const entry of state.taxRules) {
    if (entry.supplyType !== "INTRASTATE") continue;
    if (entry.effectiveFrom > todayIso) continue;
    if (entry.effectiveTo && entry.effectiveTo < todayIso) continue;

    const current = bestTaxRuleByCategory.get(entry.taxCategoryId);
    if (!current) {
      bestTaxRuleByCategory.set(entry.taxCategoryId, {
        effectiveFrom: entry.effectiveFrom,
        components: entry.components,
      });
    } else if (entry.effectiveFrom.localeCompare(current.effectiveFrom) > 0) {
      // Strictly greater: updates only on later date. On equal date (tie), earlier array entry is preserved.
      bestTaxRuleByCategory.set(entry.taxCategoryId, {
        effectiveFrom: entry.effectiveFrom,
        components: entry.components,
      });
    }
  }
  for (const [catId, rule] of bestTaxRuleByCategory) {
    const rate = rule.components.reduce((sum, component) => sum + Number(component.rate.toString()) * 100, 0);
    activeTaxRateByCategory.set(catId, rate);
  }
  const taxRateFor = (categoryId: string): number => activeTaxRateByCategory.get(categoryId) ?? 0;

  // 2. Pre-index last POSTED sale line and last purchase line by array/line order
  const lastSaleLineByItem = new Map<string, (typeof state.invoices)[0]["lines"][0]>();
  for (const invoice of state.invoices) {
    if (invoice.status !== "POSTED") continue;
    for (const line of invoice.lines) {
      if (line.itemId) lastSaleLineByItem.set(line.itemId, line);
    }
  }

  const lastPurchaseLineByItem = new Map<string, (typeof state.bills)[0]["lines"][0]>();
  for (const bill of state.bills) {
    for (const line of bill.lines) {
      if (line.itemId) lastPurchaseLineByItem.set(line.itemId, line);
    }
  }

  // 3. Pre-index opening movements by item
  const openingByItem = new Map<string, { qty: number; value: number }>();
  for (const move of state.movements) {
    if (move.source.kind === "OPENING_STOCK") {
      const cur = openingByItem.get(move.itemId);
      const qty = Number(move.quantity.toString());
      const val = paise(move.value);
      if (!cur) {
        openingByItem.set(move.itemId, { qty, value: val });
      } else {
        cur.qty += qty;
        cur.value += val;
      }
    }
  }

  const movementBalances = new Map<string, { qty: number; value: number }>();
  // Return movements carry the return/credit-note id as their source. The UI's
  // reference column resolves bill/invoice ids, so map back to the originating
  // document (falling back to the source id if it is not in the snapshot).
  const purchaseReturnBill = new Map(state.purchaseReturns.map((r) => [r.id, r.billId]));
  const creditNoteInvoice = new Map(state.creditNotes.map((n) => [n.id, n.invoiceId]));
  const stockMovements = state.movements.slice().sort((a, b) => a.businessDate.localeCompare(b.businessDate)).map((m) => {
    const old = movementBalances.get(m.itemId) ?? { qty: 0, value: 0 };
    const qty = Number(m.quantity.toString()); const value = paise(m.value);
    const next = { qty: old.qty + qty, value: old.value + value };
    movementBalances.set(m.itemId, next);
    const kind = m.source.kind;
    const type =
      kind === "OPENING_STOCK"
        ? ("opening" as const)
        : kind === "PURCHASE_RECEIPT"
          ? ("purchase" as const)
          : kind === "SALE_ISSUE"
            ? ("sale" as const)
            : kind === "SALES_RETURN"
              ? ("return-in" as const)
              : kind === "PURCHASE_RETURN"
                ? ("return-out" as const)
                : kind === "TRANSFER_IN"
                  ? ("transfer-in" as const)
                  : kind === "TRANSFER_OUT"
                    ? ("transfer-out" as const)
                    : ("adjustment" as const);
    const refType =
      kind === "OPENING_STOCK"
        ? ("opening" as const)
        : kind === "PURCHASE_RECEIPT" || kind === "PURCHASE_RETURN"
          ? ("bill" as const)
          : kind === "SALE_ISSUE" || kind === "SALES_RETURN"
            ? ("invoice" as const)
            : kind === "TRANSFER_IN" || kind === "TRANSFER_OUT"
              ? ("transfer" as const)
              : ("manual" as const);
    const refId = kind === "PURCHASE_RETURN" ? purchaseReturnBill.get(m.source.id) ?? m.source.id : kind === "SALES_RETURN" ? creditNoteInvoice.get(m.source.id) ?? m.source.id : m.source.id;
    return { id: m.id, itemId: m.itemId, date: iso(m.businessDate), type, qty, rate: qty ? Math.abs(value / qty) : 0,
      value, refType, refId, runningQty: next.qty, runningValue: next.value };
  });

  // 4 & 5. Pre-index allocations (by receipt, invoice, and active invoice IDs per receipt)
  const allocationsByReceipt = new Map<string, bigint>();
  const allocationsByInvoice = new Map<string, bigint>();
  const invoiceIdsByReceipt = new Map<string, string[]>();
  for (const allocation of state.allocations) {
    if (allocation.reversedByAllocationId) continue;
    allocationsByReceipt.set(allocation.receiptId, (allocationsByReceipt.get(allocation.receiptId) ?? BigInt(0)) + allocation.amount.paise);
    if (allocation.targetType === "INVOICE" && allocation.targetId) {
      allocationsByInvoice.set(allocation.targetId, (allocationsByInvoice.get(allocation.targetId) ?? BigInt(0)) + allocation.amount.paise);
      const list = invoiceIdsByReceipt.get(allocation.receiptId);
      if (!list) {
        invoiceIdsByReceipt.set(allocation.receiptId, [allocation.targetId]);
      } else {
        list.push(allocation.targetId);
      }
    }
  }

  // 4. Pre-index bill payment sums
  const paymentsByBill = new Map<string, bigint>();
  for (const p of state.billPayments) {
    paymentsByBill.set(p.billId, (paymentsByBill.get(p.billId) ?? BigInt(0)) + p.amount.paise);
  }

  const returnsByBill = new Map<string, number>();
  for (const r of state.purchaseReturns) returnsByBill.set(r.billId, (returnsByBill.get(r.billId) ?? 0) + paise(r.total));
  const creditsByInvoice = new Map<string, number>();
  for (const note of state.creditNotes) if (note.status === "POSTED") creditsByInvoice.set(note.invoiceId, (creditsByInvoice.get(note.invoiceId) ?? 0) + paise(note.totals.total));
  const journalDateById = new Map(state.journals.map((j) => [j.id, iso(j.effectiveDate)]));
  const purchaseReturns = state.purchaseReturns.map((r) => ({ id: r.id, number: r.number, billId: r.billId, partyId: r.supplierPartyId, date: iso(r.businessDate), reason: r.reason, taxable: paise(r.taxableValue), tax: paise(r.taxAmount), total: paise(r.total), journalId: r.journalId, createdAt: iso(r.businessDate) }));
  const creditNotes = state.creditNotes.filter((n) => n.status === "POSTED").map((n) => ({ id: n.id, number: n.number, invoiceId: n.invoiceId, partyId: n.buyerPartyId, date: iso(n.businessDate), reason: n.reason, taxable: paise(n.totals.taxable), tax: paise(n.totals.tax), total: paise(n.totals.total), lines: n.lines.map((line) => ({ invoiceLineId: line.invoiceLineId, quantity: Number(line.quantity.toString()) })) }));
  const supplierAdjustments = state.supplierAdjustments.map((a) => ({ id: a.id, number: a.number, kind: a.kind, partyId: a.supplierPartyId, date: journalDateById.get(a.journalId ?? "") ?? iso(a.postedAt), reason: a.reason, amount: paise(a.amount), inputTaxAdjustment: paise(a.inputTaxAdjustment), journalId: a.journalId, createdAt: iso(a.postedAt) }));
  return {
    business: {
      address: business.address, stateCode: business.stateCode,
      id: business.id, name: business.name, legalName: business.legalName, upiId: business.upiId, gstin: business.gstin ?? "",
      city: business.city ?? "", state: business.state ?? "", placeOfSupply: business.placeOfSupply ?? business.stateCode ?? "", fy: `FY ${fyYear}-${String((fyYear + 1) % 100).padStart(2, "0")}`, financialYearStartMonth: fyStart, period: accountingPeriodOf(todayIso), currency: "INR",
    },
    accounts: state.accounts.map((a) => ({ code: a.code, name: a.name, type: a.type.toLowerCase() as "asset" | "liability" | "equity" | "income" | "expense", isControl: Boolean(a.control), openingBalance: 0 })),
    parties: state.parties.map((p) => ({ id: p.id, name: p.name, type: p.kind.toLowerCase() as "customer" | "supplier" | "both", gstin: p.gstin, phone: p.phone, email: p.email, city: p.addresses[0]?.city ?? "", state: p.addresses[0]?.stateCode ?? "", placeOfSupply: p.addresses[0]?.stateCode ?? "", creditDays: p.creditDays, openingReceivable: 0, openingPayable: 0, createdAt: iso(p.createdAt) })),
    items: state.items.map((i) => {
      const saleLine = lastSaleLineByItem.get(i.id);
      const purchaseLine = lastPurchaseLineByItem.get(i.id);
      const opening = openingByItem.get(i.id);
      return { id: i.id, sku: i.sku, name: i.name, hsn: i.hsn, unit: i.baseUnit, taxRate: taxRateFor(i.taxCategoryId),
        salePrice: saleLine ? Number(saleLine.unitPrice.toPaise().unscaled) : 0,
        purchasePrice: purchaseLine ? Number(purchaseLine.unitPrice.toPaise().unscaled) : 0,
        openingQty: opening ? opening.qty : 0,
        openingValue: opening ? opening.value : 0, reorderLevel: i.reorderLevel };
    }),
    locations: state.locations.map((location) => ({
      id: location.id,
      name: location.name,
      active: location.active,
      code: location.code,
      kind: location.kind ?? "WAREHOUSE",
      isDefault: location.isDefault ?? false,
      address: location.address,
    })),
    invoices: state.invoices.map((i) => ({
      id: i.id, number: i.number, partyId: i.buyerPartyId,
      partySnapshot: { name: i.buyerSnapshot?.name ?? partyById.get(i.buyerPartyId)?.name ?? "", gstin: i.buyerSnapshot?.gstin, placeOfSupply: i.placeOfSupply },
      date: iso(i.invoiceDate), dueDate: i.dueDate ? iso(i.dueDate) : undefined, status: i.status.toLowerCase() as "draft" | "validated" | "posted" | "cancelled",
      lines: i.lines.map((l) => ({ id: l.id, itemId: l.itemId ?? "", description: l.description, hsn: l.hsn,
        qty: Number(l.quantity.toString()), rate: Number(l.unitPrice.toPaise().unscaled),
        taxRate: l.taxLines.reduce((sum, tax) => sum + Number(tax.rate.toString()) * 100, 0), taxable: paise(l.taxableValue),
        cgst: paise(l.taxLines.find((t) => t.component === "CGST")?.amount),
        sgst: paise(l.taxLines.find((t) => t.component === "SGST")?.amount),
        igst: paise(l.taxLines.find((t) => t.component === "IGST")?.amount), total: paise(l.lineTotal) })),
      taxable: paise(i.totals.taxable),
      cgst: i.lines.reduce((sum, l) => sum + paise(l.taxLines.find((t) => t.component === "CGST")?.amount), 0),
      sgst: i.lines.reduce((sum, l) => sum + paise(l.taxLines.find((t) => t.component === "SGST")?.amount), 0),
      igst: i.lines.reduce((sum, l) => sum + paise(l.taxLines.find((t) => t.component === "IGST")?.amount), 0),
      total: paise(i.totals.total), allocated: Number(allocationsByInvoice.get(i.id) ?? BigInt(0)), credited: creditsByInvoice.get(i.id) ?? 0,
      cogs: i.lines.reduce((sum, l) => sum + paise(l.cogs), 0), isInterState: i.supplyType === "INTERSTATE", createdAt: i.createdAt, notes: i.notes,
    })),
    bills: state.bills.map((b) => ({
      id: b.id, number: b.number, partyId: b.supplierPartyId,
      partySnapshot: { name: partyById.get(b.supplierPartyId)?.name ?? "", gstin: partyById.get(b.supplierPartyId)?.gstin, placeOfSupply: "" },
      date: iso(b.billDate), status: "posted" as const,
      lines: b.lines.map((l) => ({ id: l.id, itemId: l.itemId ?? "", description: l.description, hsn: l.hsn,
        qty: Number(l.quantity.toString()), rate: Number(l.unitPrice.toPaise().unscaled),
        taxRate: l.taxLines.reduce((sum, tax) => sum + Number(tax.rate.toString()) * 100, 0), taxable: paise(l.taxableValue),
        cgst: paise(l.taxLines.find((t) => t.component === "CGST")?.amount),
        sgst: paise(l.taxLines.find((t) => t.component === "SGST")?.amount),
        igst: paise(l.taxLines.find((t) => t.component === "IGST")?.amount), total: paise(l.lineTotal) })),
      taxable: paise(b.totals.taxable),
      cgst: b.lines.reduce((sum, l) => sum + paise(l.taxLines.find((t) => t.component === "CGST")?.amount), 0),
      sgst: b.lines.reduce((sum, l) => sum + paise(l.taxLines.find((t) => t.component === "SGST")?.amount), 0),
      igst: b.lines.reduce((sum, l) => sum + paise(l.taxLines.find((t) => t.component === "IGST")?.amount), 0),
      total: paise(b.totals.total),
      allocated: Number(paymentsByBill.get(b.id) ?? BigInt(0)),
      returned: returnsByBill.get(b.id) ?? 0,
      createdAt: b.createdAt,
    })),
    receipts: state.receipts.map((r) => ({ id: r.id, number: r.id.slice(0, 8), partyId: r.partyId ?? "", invoiceIds: invoiceIdsByReceipt.get(r.id) ?? [], date: iso(r.businessDate), amount: paise(r.amount), method: r.method === "UPI" ? "upi" as const : r.method === "CASH" ? "cash" as const : "bank" as const, providerRef: r.providerPaymentId, status: r.status === "CONFIRMED" ? "verified" as const : r.status === "PENDING" ? "pending" as const : "failed" as const, allocated: Number(allocationsByReceipt.get(r.id) ?? BigInt(0)), createdAt: r.receivedAt })),
    payments: state.billPayments.map((p) => ({ id: p.id, number: p.id.slice(0, 8), partyId: p.supplierPartyId, billIds: [p.billId], date: iso(p.businessDate), amount: paise(p.amount), method: p.method === "UPI" ? "upi" as const : p.method === "CASH" ? "cash" as const : "rtgs" as const, status: "verified" as const, allocated: paise(p.amount), createdAt: p.createdAt })),
    journals: state.journals.map((j) => ({ id: j.id, number: j.id.slice(0, 8), date: iso(j.effectiveDate), source: `${j.source.kind}.${j.source.action}`, refId: j.source.id, description: j.description, lines: j.lines.map((l) => ({ accountCode: l.account, debit: paise(l.debit), credit: paise(l.credit), partyId: l.partyId })), reversalOf: j.reversalOf, postedAt: j.createdAt })),
    purchaseReturns,
    creditNotes,
    supplierAdjustments,
    stockMovements,
  };
}
