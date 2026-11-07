import {
  cell,
  hasAnyColumn,
  headerIndex,
  moneyCell,
  parseCsv,
  type CsvParseResult,
} from "./csv.js";

export interface BankStatementRow {
  date: string;
  reference: string;
  withdrawalPaise: bigint;
  depositPaise: bigint;
  balancePaise?: bigint;
}

const DATE_ALIASES = ["date", "valuedate", "txndate", "transactiondate"];
const REFERENCE_ALIASES = ["reference", "narration", "description", "particulars", "remarks", "chequeno"];
const BALANCE_ALIASES = ["balance", "closingbalance", "runningbalance"];
const WITHDRAWAL_ALIASES = ["withdrawal", "debit", "dr", "withdrawals", "moneyout"];
const DEPOSIT_ALIASES = ["deposit", "credit", "cr", "deposits", "moneyin"];
const ALL_ALIASES = [
  ...DATE_ALIASES,
  ...REFERENCE_ALIASES,
  ...BALANCE_ALIASES,
  ...WITHDRAWAL_ALIASES,
  ...DEPOSIT_ALIASES,
];

/**
 * Parse a bank statement CSV into normalised movement rows. Money-out
 * (withdrawal) and money-in (deposit) are separated; a debit/credit column is
 * also accepted.
 *
 * Rows with a missing date, no withdrawal/deposit amount at all, or any
 * non-empty unparseable money cell (e.g. "1000.00 Dr") are skipped and
 * reported in `errors` (each message references its 1-based CSV row) instead
 * of becoming phantom zero-value rows. A file whose first row matches no known
 * bank statement column is reported as likely headerless.
 */
export function parseBankStatementCsv(text: string): CsvParseResult<BankStatementRow> {
  const rows = parseCsv(text);
  if (rows.length === 0) return { rows: [], errors: [] };
  const header = rows[0]!;
  const index = headerIndex(header);
  if (!hasAnyColumn(index, ...ALL_ALIASES)) {
    return {
      rows: [],
      errors: [
        "row 1: header matches no known bank statement column (Date, Reference, Withdrawal, Deposit, Balance); the file may be missing its header row",
      ],
    };
  }
  const out: BankStatementRow[] = [];
  const errors: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    const problems: string[] = [];
    const date = cell(row, index, ...DATE_ALIASES);
    if (date === "") problems.push("missing Date");
    const withdrawal = moneyCell(header, row, index, ...WITHDRAWAL_ALIASES);
    const deposit = moneyCell(header, row, index, ...DEPOSIT_ALIASES);
    const balance = moneyCell(header, row, index, ...BALANCE_ALIASES);
    for (const money of [withdrawal, deposit, balance]) {
      if (money.problem !== undefined) problems.push(money.problem);
    }
    if (
      withdrawal.value === undefined &&
      deposit.value === undefined &&
      withdrawal.problem === undefined &&
      deposit.problem === undefined
    ) {
      problems.push("has neither Withdrawal nor Deposit amount");
    }
    if (problems.length > 0) {
      for (const problem of problems) errors.push(`row ${i + 1}: ${problem}`);
      continue;
    }
    out.push({
      date,
      reference: cell(row, index, ...REFERENCE_ALIASES),
      withdrawalPaise: withdrawal.value ?? 0n,
      depositPaise: deposit.value ?? 0n,
      balancePaise: balance.value,
    });
  }
  return { rows: out, errors };
}
