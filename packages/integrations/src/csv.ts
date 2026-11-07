/**
 * Minimal RFC 4180-style CSV parser. Handles quoted fields, embedded commas,
 * embedded quotes and CRLF line endings. Returns arrays of string cells.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ",") {
      pushField();
      i++;
      continue;
    }
    if (ch === "\r" && text[i + 1] === "\n") {
      pushRow();
      i += 2;
      continue;
    }
    if (ch === "\n") {
      pushRow();
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field.length > 0 || row.length > 0) pushRow();
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/** Index a header row into a name -> column index map (case/space tolerant). */
export function headerIndex(header: string[]): Map<string, number> {
  const map = new Map<string, number>();
  header.forEach((h, i) => {
    const key = normalizeHeader(h);
    if (!map.has(key)) map.set(key, i);
  });
  return map;
}

export function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function cell(row: string[], index: Map<string, number>, ...names: string[]): string {
  for (const name of names) {
    const i = index.get(normalizeHeader(name));
    if (i !== undefined && row[i] !== undefined) return row[i]!.trim();
  }
  return "";
}

/**
 * Parse a numeric cell that may carry commas, a currency symbol, NBSP or sign,
 * and parenthesized negatives. Sub-paise remainders round half-up on the third
 * decimal, matching the domain money policy (packages/domain/src/money). Text
 * that is not a number (e.g. "1000.00 Dr") yields undefined: callers must
 * report it, never default it to zero.
 */
export function parseNumberCell(value: string): bigint | undefined {
  const cleaned = value.replace(/[₹,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return undefined;
  const negative = cleaned.startsWith("-");
  const body = negative ? cleaned.slice(1) : cleaned;
  const dot = body.indexOf(".");
  const intPart = dot === -1 ? body : body.slice(0, dot);
  const fracPart = dot === -1 ? "" : body.slice(dot + 1);
  let paise = BigInt(intPart) * 100n + BigInt((fracPart + "00").slice(0, 2));
  // Round half-up on the third decimal (1.005 -> 101, 1.004 -> 100).
  if (BigInt((fracPart + "0").slice(2, 3)) >= 5n) paise += 1n;
  return negative ? -paise : paise;
}

/** Result of parsing one CSV money field. */
export interface MoneyCellResult {
  /** Parsed paise; undefined when the cell is absent or empty. */
  value?: bigint;
  /** Set when a non-empty cell could not be parsed as a money amount. */
  problem?: string;
}

/** Outcome of a record-oriented CSV parse: valid rows plus reported problems. */
export interface CsvParseResult<T> {
  rows: T[];
  /** One human-readable problem per skipped row or bad header, each prefixed with its 1-based row number. */
  errors: string[];
}

/**
 * Parse one money cell among column aliases. An absent column or empty cell is
 * a legitimate "not reported" ({ value: undefined }); a non-empty cell that
 * does not parse is returned as a problem so the caller can report and skip
 * the row instead of defaulting the amount to zero.
 */
export function moneyCell(
  header: string[],
  row: string[],
  index: Map<string, number>,
  ...names: string[]
): MoneyCellResult {
  for (const name of names) {
    const i = index.get(normalizeHeader(name));
    if (i === undefined || row[i] === undefined) continue;
    const raw = row[i]!.trim();
    const label = header[i]?.trim() || name;
    if (raw === "") return { value: undefined };
    const value = parseNumberCell(raw);
    if (value === undefined) {
      return { problem: `${label} value "${raw}" is not a valid amount` };
    }
    return { value };
  }
  return { value: undefined };
}

/**
 * Parse a required money column. Records a problem (and returns undefined)
 * whenever the cell is absent, empty or unparseable.
 */
export function requiredMoney(
  header: string[],
  row: string[],
  index: Map<string, number>,
  problems: string[],
  label: string,
  ...names: string[]
): bigint | undefined {
  const result = moneyCell(header, row, index, ...names);
  if (result.problem !== undefined) {
    problems.push(result.problem);
    return undefined;
  }
  if (result.value === undefined) {
    problems.push(`missing ${label}`);
    return undefined;
  }
  return result.value;
}

/**
 * Parse an optional money column. Absent/empty yields undefined (the caller
 * may default it to zero); a non-empty unparseable cell records a problem.
 */
export function optionalMoney(
  header: string[],
  row: string[],
  index: Map<string, number>,
  problems: string[],
  ...names: string[]
): bigint | undefined {
  const result = moneyCell(header, row, index, ...names);
  if (result.problem !== undefined) {
    problems.push(result.problem);
    return undefined;
  }
  return result.value;
}

/** True when the header contains at least one of the named columns. */
export function hasAnyColumn(index: Map<string, number>, ...names: string[]): boolean {
  return names.some((name) => index.has(normalizeHeader(name)));
}
