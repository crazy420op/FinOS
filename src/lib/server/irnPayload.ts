import { createHash } from "node:crypto";
import type { IrnGenerateRequest } from "@finos/integrations";
import type { Invoice, Party, Business, Item } from "@/lib/types";
import { validateForIrn } from "./irnSim";
import { InputError } from "./commands";

export interface IrnAddresses {
  seller: { address: string; city: string; stateCode: string };
  buyer: { line1: string; city: string; stateCode: string; pincode: string };
}

/** Sort object keys recursively; preserve array order and the exact wire values. */
export function canonicalHash(payload: unknown): string {
  function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
    return value;
  }
  return createHash("sha256").update(JSON.stringify(canonical(payload))).digest("hex");
}

/** Matches canonical e-invoice qty/rate/paise semantics; no demo address defaults. */
export function buildIrnRequest(inv: Invoice, party: Party, business: Business, items: Item[], addresses: IrnAddresses): IrnGenerateRequest {
  const errors = validateForIrn(inv, party, business);
  for (const [field, value] of Object.entries(addresses.seller)) if (!value?.trim()) errors.push({ field: `seller.${field}`, message: "Registered seller address, city and state are required" });
  for (const [field, value] of Object.entries(addresses.buyer)) if (!value?.trim()) errors.push({ field: `buyer.${field}`, message: "Registered buyer address, city, state and pincode are required" });
  if (!/^\d{6}$/.test(addresses.buyer.pincode)) errors.push({ field: "buyer.pincode", message: "Valid buyer pincode required" });
  if (addresses.seller.stateCode !== business.gstin.slice(0,2) || addresses.buyer.stateCode !== party.gstin?.slice(0,2)) errors.push({ field: "stateCode", message: "Registration state must match GSTIN" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inv.date) || !Number.isFinite(Date.parse(inv.date)) || new Date(inv.date).toISOString().slice(0,10) !== inv.date) errors.push({ field: "date", message: "Valid invoice date required" });
  if (!inv.number.trim() || !inv.lines.length) errors.push({ field: "invoice", message: "Invoice number and lines required" });
  for (const line of inv.lines) {
    const item = items.find((entry) => entry.id === line.itemId);
    if (!item?.name || !item.unit) errors.push({ field: "item", message: "Catalogue name and unit required" });
    if (!Number.isFinite(line.qty) || line.qty <= 0 || ![0,5,12,18,28].includes(line.taxRate)) errors.push({ field: "line", message: "Valid quantity and percentage tax rate required" });
    if (![line.rate,line.taxable,line.cgst,line.sgst,line.igst,line.total].every((value) => Number.isSafeInteger(value) && value >= 0)) errors.push({ field: "money", message: "Amounts must be safe integer paise" });
    if (line.total !== line.taxable + line.cgst + line.sgst + line.igst || Math.abs(Math.round(line.taxable * line.taxRate / 100) - line.cgst - line.sgst - line.igst) > 1) errors.push({ field: "tax", message: "Line tax/total mismatch" });
  }
  for (const field of ["taxable", "cgst", "sgst", "igst", "total"] as const) if (inv.lines.reduce((sum, line) => sum + line[field],0) !== inv[field]) errors.push({ field, message: "Line amounts must sum to invoice amounts" });
  if (errors.length) throw new InputError(errors.map((error) => `${error.field}: ${error.message}`).join("; "));
  return {
    businessGstin: business.gstin, invoiceId: inv.id, docType: "INV", docNumber: inv.number, docDate: inv.date,
    supplierGstin: business.gstin, supplierName: business.legalName, supplierAddress: addresses.seller.address, supplierPlace: addresses.seller.city, supplierStateCode: addresses.seller.stateCode,
    recipientGstin: party.gstin, recipientName: party.name, recipientAddress: addresses.buyer.line1, recipientPlace: addresses.buyer.city, recipientStateCode: addresses.buyer.stateCode,
    totalValue: inv.total/100, taxableValue: inv.taxable/100, cgst: inv.cgst/100, sgst: inv.sgst/100, igst: inv.igst/100,
    items: inv.lines.map((line,index) => ({ serialNumber: index+1, productName: items.find((item) => item.id === line.itemId)!.name, description: line.description, hsnCode: line.hsn, quantity: line.qty, unit: items.find((item) => item.id === line.itemId)!.unit, unitPrice: line.rate/100, taxableAmount: line.taxable/100, taxRate: line.taxRate, cgstAmount: line.cgst/100, sgstAmount: line.sgst/100, igstAmount: line.igst/100 })),
  };
}
