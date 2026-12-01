// Money helpers — integer paise everywhere per build plan §4.

import { kolkataToday } from "@finos/domain/dates";

export function formatINR(paise: number, opts?: { showSymbol?: boolean; sign?: boolean }): string {
  const showSymbol = opts?.showSymbol ?? true;
  const sign = opts?.sign ?? false;
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = abs / 100;
  // Indian grouping: last 3 digits, then groups of 2
  const [intPart, decPart] = rupees.toFixed(2).split(".");
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  const numStr = `${grouped}.${decPart}`;
  const prefix = showSymbol ? "₹" : "";
  if (negative) return `-${prefix}${numStr}`;
  if (sign) return `+${prefix}${numStr}`;
  return `${prefix}${numStr}`;
}

export function formatINRShort(paise: number): string {
  const abs = Math.abs(paise);
  const sign = paise < 0 ? "-" : "";
  // Convert paise to rupees first
  const rupees = abs / 100;
  if (rupees >= 1_00_00_000) return `${sign}₹${(rupees / 1_00_00_000).toFixed(2)} Cr`;
  if (rupees >= 1_00_000) return `${sign}₹${(rupees / 1_00_000).toFixed(2)} L`;
  if (rupees >= 1_000) return `${sign}₹${(rupees / 1_000).toFixed(1)}K`;
  return `${sign}₹${rupees.toFixed(0)}`;
}

export function formatQty(qty: number): string {
  // strip trailing zeros
  const fixed = qty.toFixed(3);
  return fixed.replace(/\.?0+$/, "");
}

export function parsePaise(input: string): number {
  // accepts "1234.56" or "1,234.56" -> 123456
  const cleaned = input.replace(/[^0-9.\-]/g, "");
  const n = parseFloat(cleaned);
  if (isNaN(n)) return 0;
  return Math.round(n * 100);
}

export function todayISO(now: Date = new Date()): string {
  return kolkataToday(now);
}

export function formatDate(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function daysBetween(a: string, b: string): number {
  // Parse ISO date strings as UTC to avoid timezone drift. Using local-time
  // Date construction + toISOString() shifts the date by the timezone offset,
  // which causes hydration mismatches between server (UTC) and client (IST).
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  const d1 = Date.UTC(ay, am - 1, ad);
  const d2 = Date.UTC(by, bm - 1, bd);
  return Math.round((d2 - d1) / 86_400_000);
}

export function addDays(iso: string, days: number): string {
  // UTC-only arithmetic so the result is the same on server and client
  // regardless of the runtime timezone (see daysBetween note above).
  const [y, m, d] = iso.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

// GST split for intra-state: half CGST, half SGST. Inter-state: full IGST.
export function splitTax(taxable: number, rate: number, interState: boolean) {
  const tax = Math.round((taxable * rate) / 100);
  if (interState) {
    return { cgst: 0, sgst: 0, igst: tax, total: tax };
  }
  const half = Math.floor(tax / 2);
  const other = tax - half;
  return { cgst: half, sgst: other, igst: 0, total: tax };
}

// Counter-based IDs: deterministic so the seed store builds identically on
// server and client — Math.random() here would risk hydration mismatches and
// unstable demo data across reloads.
let uidCounter = 0;
export function uid(prefix = "id"): string {
  uidCounter += 1;
  return `${prefix}_${String(uidCounter).padStart(6, "0")}`;
}
