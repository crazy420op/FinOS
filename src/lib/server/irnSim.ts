// IRN (e-invoice) simulation service.
//
// Implements the REAL NIC derivation + validation rules so the demo behaves
// exactly like the production flow — only the transport (HTTP call to
// https://einvoice1.gst.gov.in + digital signing) is simulated:
//
//   1. IRN = SHA-256(sellerGstin + financialYear + docType + docNumber) —
//      the actual NIC v1.03 spec formula (64-char hex, FY as "YYYY-YY").
//   2. GSTIN validation uses the real mod-36 checksum algorithm (weights
//      [1..36] cycling over chars "0-9A-Z", check char last).
//   3. AckNo is a numeric reference and AckDt an ISO timestamp. NIC's wire
//      format for AckDt is "YYYY-MM-DD HH:MM:SS"; the API layer normalizes
//      the persisted value to ISO before returning it.
//
// Swap-in for production: replace `generateIrn` with a signed POST to the
// NIC /irp/v1/generate endpoint via your ASP/GSP; the response shape is
// already identical.

import { createHash } from "crypto";
import type { Business, Invoice, Item, Party } from "@/lib/types";
import { buildEInvoicePayload, type EInvoiceResponse } from "@/lib/einvoice";

// ---------- GSTIN validation (real algorithm) ----------

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_LENGTH = 15;

/** GSTIN checksum per the GST Developer Network algorithm:
 *  hash per char = (code×mult) div 36 + (code×mult) mod 36, alternating
 *  multiplier 1/2 left→right over the first 14 chars; check char index =
 *  (36 − (Σhash mod 36)) mod 36. Verified against 27AAPFU0939F1ZV. */
export function isValidGstin(gstin: string): boolean {
  if (!/^[0-9A-Z]{15}$/.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < GSTIN_LENGTH - 1; i++) {
    const val = GSTIN_CHARS.indexOf(gstin[i]);
    if (val < 0) return false;
    const weight = i % 2 === 0 ? 1 : 2;
    const product = val * weight;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const checkIdx = (36 - (sum % 36)) % 36;
  return GSTIN_CHARS[checkIdx] === gstin[14];
}

// ---------- validation of the e-invoice payload ----------

export interface IrnValidationError {
  field: string;
  message: string;
}

export function validateForIrn(
  inv: Invoice,
  party: Party,
  business: Business,
): IrnValidationError[] {
  const errors: IrnValidationError[] = [];

  if (inv.status !== "posted") {
    errors.push({ field: "status", message: "Only posted invoices can be e-invoiced" });
  }
  if (!isValidGstin(business.gstin)) {
    errors.push({ field: "seller.gstin", message: `Seller GSTIN ${business.gstin} fails checksum` });
  }
  if (!party.gstin) {
    errors.push({ field: "buyer.gstin", message: "Buyer is unregistered (URP) — IRN not applicable for B2C" });
  } else if (!isValidGstin(party.gstin)) {
    errors.push({ field: "buyer.gstin", message: `Buyer GSTIN ${party.gstin} fails checksum` });
  }
  // Total must equal taxable + taxes
  if (inv.total !== inv.taxable + inv.cgst + inv.sgst + inv.igst) {
    errors.push({ field: "total", message: "Total does not equal taxable + CGST + SGST + IGST" });
  }
  // Lines must sum to header amounts
  const lineTaxable = inv.lines.reduce((s, l) => s + l.taxable, 0);
  if (lineTaxable !== inv.taxable) {
    errors.push({ field: "lines", message: "Line taxable values do not sum to invoice taxable" });
  }
  for (const l of inv.lines) {
    if (!/^\d{4,8}$/.test(l.hsn)) {
      errors.push({ field: `hsn:${l.hsn}`, message: `Invalid HSN "${l.hsn}" (must be 4–8 digits)` });
      break;
    }
  }
  return errors;
}

// ---------- IRN generation (real formula, simulated transport) ----------

/** Indian financial year (1 April – 31 March) in NIC's "YYYY-YY" form. */
function financialYearOf(docDate: string): string {
  const year = Number(docDate.slice(0, 4));
  const month = Number(docDate.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${String(startYear + 1).slice(2)}`;
}

export function irnFrom(gstin: string, docNo: string, docDate: string): string {
  // NIC v1.03: hash of Supplier GSTIN + Fin. Year + Doc Type + Doc Number.
  // The doc type is always "INV" for sales invoices (see buildEInvoicePayload).
  return createHash("sha256").update(gstin + financialYearOf(docDate) + "INV" + docNo).digest("hex");
}

export async function generateIrn(
  inv: Invoice,
  party: Party,
  business: Business,
  items: Item[],
): Promise<EInvoiceResponse> {
  const errors = validateForIrn(inv, party, business);
  if (errors.length > 0) {
    return {
      InfoDtls: {
        StatusCd: "0",
        StatusDesc: errors.map((e) => `${e.field}: ${e.message}`).join("; "),
      },
      Status: 0,
    };
  }

  // Build the full NIC payload (kept for the transport layer / audit trail)
  const _payload = buildEInvoicePayload(inv, party, business, items);

  const irn = irnFrom(business.gstin, inv.number, inv.date);
  const ackNo = Math.floor(1_000_000_000 + Math.random() * 8_999_999_999);
  const ackDt = new Date().toISOString();

  return {
    AckNo: ackNo,
    AckDt: ackDt,
    Irn: irn,
    Status: 1,
    Remarks: "Generated by finOS IRN simulator (NIC v1.03-compatible derivation)",
  };
}

export function cancelIrn(irn: string, reason: string): EInvoiceResponse {
  // In production: POST /irp/v1/cancel with the IRN + reason code
  return {
    Irn: irn,
    Status: 0,
    Remarks: `Cancelled: ${reason}`,
  };
}
