import { XMLParser } from "fast-xml-parser";

/**
 * Tally XML export (XML Integration format) importer. This is an explicit,
 * best-effort extractor for a known Tally export shape; it does NOT claim
 * universal Tally support (see plan §8). XML external entities are rejected
 * before parsing.
 */

export interface TallyLedger {
  name: string;
  gstin?: string;
  openingBalance?: string;
  group?: string;
}

export interface TallyStockItem {
  name: string;
  hsn?: string;
  baseUnit?: string;
  openingQuantity?: string;
  openingRate?: string;
  openingValue?: string;
}

export interface TallyImportResult {
  ledgers: TallyLedger[];
  stockItems: TallyStockItem[];
}

const XXE_RE = /<!DOCTYPE|<!ENTITY/i;

export function assertNoExternalEntities(xml: string): void {
  if (XXE_RE.test(xml)) {
    throw new Error("XML external entities are not allowed");
  }
}

/** Collect all objects whose key matches `tagName`, anywhere in the tree. */
function collect(node: unknown, tagName: string, out: Record<string, unknown>[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collect(item, tagName, out);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  for (const [key, value] of Object.entries(node)) {
    if (key.toUpperCase() === tagName.toUpperCase()) {
      if (Array.isArray(value)) {
        for (const item of value) if (item && typeof item === "object") out.push(item as Record<string, unknown>);
      } else if (value && typeof value === "object") {
        out.push(value as Record<string, unknown>);
      }
      continue;
    }
    collect(value, tagName, out);
  }
}

/** Depth-first search for the first value matching any of `keys` (case-insensitive). */
function textOf(node: unknown, ...keys: string[]): string | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = textOf(item, ...keys);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof node !== "object" || node === null) return undefined;
  const record = node as Record<string, unknown>;
  const wanted = new Set(keys.map((k) => k.toUpperCase()));
  for (const [key, value] of Object.entries(record)) {
    if (key.toUpperCase() === "#TEXT") continue;
    if (wanted.has(key.toUpperCase())) {
      const direct = textOf(value, ...keys);
      if (direct !== undefined) return direct;
      if (typeof value === "string" || typeof value === "number") return String(value).trim();
      // A matching key with an object value: look for a scalar under it.
      const scalar = scalarValue(value);
      if (scalar !== undefined) return scalar;
      continue;
    }
    const nested = textOf(value, ...keys);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function scalarValue(node: unknown): string | undefined {
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    return String(node).trim();
  }
  if (typeof node !== "object" || node === null) return undefined;
  const record = node as Record<string, unknown>;
  for (const value of Object.values(record)) {
    const found = scalarValue(value);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function parseTallyXml(xml: string): TallyImportResult {
  assertNoExternalEntities(xml);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    parseTagValue: false,
    trimValues: false,
  });
  const doc = parser.parse(xml) as unknown;

  const ledgerNodes: Record<string, unknown>[] = [];
  const stockNodes: Record<string, unknown>[] = [];
  collect(doc, "LEDGER", ledgerNodes);
  collect(doc, "STOCKITEM", stockNodes);

  // Names are trimmed here (textOf trims its results) and ledgers without a
  // usable name are skipped: an unnamed ledger cannot be imported usefully.
  const ledgers: TallyLedger[] = [];
  for (const n of ledgerNodes) {
    const name = textOf(n, "NAME", "@_NAME") ?? "";
    if (name === "") continue;
    ledgers.push({
      name,
      gstin: textOf(n, "GSTIN", "REGISTRATIONNUMBER"),
      openingBalance: textOf(n, "OPENINGBALANCE", "OPENINGBALANCEAMOUNT"),
      group: textOf(n, "PARENT", "GROUP"),
    });
  }

  // OPENINGBALANCE on a STOCKITEM is a quantity (e.g. "10 Nos"); it must not
  // be duplicated into the money field openingValue, which only comes from
  // an explicit OPENINGVALUE.
  const stockItems: TallyStockItem[] = stockNodes.map((n) => ({
    name: textOf(n, "NAME", "@_NAME") ?? "",
    hsn: textOf(n, "GSTDETAILS", "HSNCODE") ?? textOf(n, "HSNCODE"),
    baseUnit: textOf(n, "BASEUNITS", "BASEUNIT"),
    openingQuantity: textOf(n, "OPENINGBALANCE", "OPENINGQTY"),
    openingRate: textOf(n, "OPENINGRATE", "OPENINGRATE"),
    openingValue: textOf(n, "OPENINGVALUE"),
  }));

  return { ledgers, stockItems };
}
