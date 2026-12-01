import { createHash } from "node:crypto";
import { apiError, apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { InputError, executeIdempotent, idempotencyKey, idempotencyReplay, jsonBody, jsonSafe, money, requiredBusinessDate, requiredExpectedVersion, requiredString } from "@/lib/server/commands";
import { loadWorkspace, runCommand } from "@/lib/server/workspace";
import { parseBankStatementCSV } from "@/lib/payments";
// Input caps: a hostile or accidental bulk import must be rejected before the
// CSV is parsed or hashed into memory.
const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_STATEMENT_ROWS = 20000;
export async function GET(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "bank.view", { mutation: false });
    const state = (await loadWorkspace(businessId)).store.snapshot();
    return setCors(apiOk(jsonSafe({ accounts: state.bankAccounts, imports: state.statementImports, rows: state.statementRows })));
  } catch (error) { return setCors(handleApiError(error)); }
}
export async function POST(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "bank.reconcile");
    const body = await jsonBody(request);
    const csv = typeof body.csv === "string" ? body.csv : undefined;
    if (csv && Buffer.byteLength(csv, "utf8") > MAX_CSV_BYTES) return setCors(apiError(413, "PAYLOAD_TOO_LARGE", "Statement CSV exceeds the 5 MB cap; split the export into smaller statements."));
    const format = body.bankFormat;
    if (csv && !["hdfc", "icici", "sbi", "axis"].includes(String(format))) throw new InputError("bankFormat must be hdfc, icici, sbi, or axis");
    const rawRows = csv ? parseBankStatementCSV(csv, format as "hdfc" | "icici" | "sbi" | "axis").map((row) => ({ valueDate: row.date, reference: row.reference || row.description, amount: ((row.credit - row.debit) / 100).toFixed(2), balance: (row.balance / 100).toFixed(2) })) : body.rows;
    if (!Array.isArray(rawRows) || !rawRows.length) throw new InputError("Statement must contain at least one valid row");
    if (rawRows.length > MAX_STATEMENT_ROWS) return setCors(apiError(413, "PAYLOAD_TOO_LARGE", `Statement exceeds the ${MAX_STATEMENT_ROWS}-row cap; split the import into smaller statements.`));
    const rows = rawRows.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) throw new InputError("Each statement row must be an object");
      const r = row as Record<string, unknown>;
      return { valueDate: requiredBusinessDate(r, "valueDate"), reference: requiredString(r, "reference"), amount: money(r.amount), balance: r.balance === undefined ? undefined : money(r.balance) };
    });
    const bankAccountId = requiredString(body, "bankAccountId");
    const raw = csv ?? JSON.stringify(rawRows);
    const key = idempotencyKey(request);
    const version = requiredExpectedVersion(request, body);
    const outcome = await runCommand(businessId, version, (workspace) => {
      const res = executeIdempotent(workspace, businessId, "bank.statement.import", key, body, () => ({
        imported: workspace.services.banking.importStatement({ businessId, bankAccountId, parserVersion: csv ? `finos-csv-${format}-v1` : "finos-json-v1", contentHash: createHash("sha256").update(raw).digest("hex"), rows }),
      }));
      return { ...res.result, replayed: res.replayed };
    }, idempotencyReplay("bank.statement.import", key, body));
    return setCors(apiOk(jsonSafe(outcome.result), { version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
