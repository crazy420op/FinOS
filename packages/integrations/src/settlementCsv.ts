import {
  cell,
  hasAnyColumn,
  headerIndex,
  optionalMoney,
  parseCsv,
  requiredMoney,
  type CsvParseResult,
} from "./csv.js";

export interface SettlementRow {
  /** Bank transfer reference; undefined when the file keys rows by Payment Id only. */
  utr?: string;
  /** Provider payment id when the file carries a Payment Id column instead of a bank UTR. */
  paymentId?: string;
  amountPaise: bigint;
  feePaise: bigint;
  feeTaxPaise: bigint;
  netPaise: bigint;
  settledAt?: string;
}

// UTRs (bank transfer references) and provider payment ids are different key
// spaces; keep them in separate fields so dedup on `utr` never sees payment ids.
const UTR_ALIASES = ["utr", "settlementid", "settlementutr"];
const PAYMENT_ID_ALIASES = ["paymentid"];
const AMOUNT_ALIASES = ["amount", "paymentamount", "grossamount"];
const FEE_ALIASES = ["fee", "fees", "servicefee"];
// `Service Fee Percentage` is a rate (e.g. 18 meaning 18%), not a paise amount,
// so it must never be imported into feeTaxPaise. `Service Tax` /
// `Service Tax Amount` are genuine tax amounts and map here.
const FEE_TAX_ALIASES = ["feetax", "gst", "tax", "servicetax", "servicetaxamount"];
const NET_ALIASES = ["netamount", "settlementamount", "net"];
const DATE_ALIASES = ["settledat", "settlementdate", "date"];
const ALL_ALIASES = [
  ...UTR_ALIASES,
  ...PAYMENT_ID_ALIASES,
  ...AMOUNT_ALIASES,
  ...FEE_ALIASES,
  ...FEE_TAX_ALIASES,
  ...NET_ALIASES,
  ...DATE_ALIASES,
];

/**
 * Parse a provider settlement report (e.g. Razorpay settlement CSV). Columns
 * are matched by name tolerantly so provider header variants still map.
 *
 * Rows with a missing/unparseable required field (UTR or Payment Id, Amount)
 * or any non-empty unparseable money cell are skipped and reported in `errors`
 * (each message references its 1-based CSV row) rather than being silently
 * dropped or zero-filled. A file whose first row matches no known settlement
 * column is reported as likely headerless.
 */
export function parseSettlementCsv(text: string): CsvParseResult<SettlementRow> {
  const rows = parseCsv(text);
  if (rows.length === 0) return { rows: [], errors: [] };
  const header = rows[0]!;
  const index = headerIndex(header);
  if (!hasAnyColumn(index, ...ALL_ALIASES)) {
    return {
      rows: [],
      errors: [
        "row 1: header matches no known settlement column (UTR, Payment Id, Amount, Fees, Fee Tax, Net Amount); the file may be missing its header row",
      ],
    };
  }
  const out: SettlementRow[] = [];
  const errors: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    const problems: string[] = [];
    const utr = cell(row, index, ...UTR_ALIASES);
    const paymentId = cell(row, index, ...PAYMENT_ID_ALIASES);
    if (utr === "" && paymentId === "") problems.push("missing UTR or Payment Id");
    const amount = requiredMoney(header, row, index, problems, "Amount", ...AMOUNT_ALIASES);
    const fee = optionalMoney(header, row, index, problems, ...FEE_ALIASES);
    const feeTax = optionalMoney(header, row, index, problems, ...FEE_TAX_ALIASES);
    const net = optionalMoney(header, row, index, problems, ...NET_ALIASES);
    const settledAt = cell(row, index, ...DATE_ALIASES);
    if (problems.length > 0) {
      for (const problem of problems) errors.push(`row ${i + 1}: ${problem}`);
      continue;
    }
    out.push({
      utr: utr || undefined,
      paymentId: paymentId || undefined,
      // No problem was recorded, so requiredMoney always parsed the Amount.
      amountPaise: amount!,
      feePaise: fee ?? 0n,
      feeTaxPaise: feeTax ?? 0n,
      netPaise: net ?? amount! - (fee ?? 0n) - (feeTax ?? 0n),
      settledAt: settledAt || undefined,
    });
  }
  return { rows: out, errors };
}
