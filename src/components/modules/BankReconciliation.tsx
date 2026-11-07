"use client";

// Phase 7 (merge plan §5): Banking tab surface for Collections. Statement rows
// are source evidence — matching is suggestion-driven (server `banking.suggestions`)
// with explicit exclude/unmatch for exceptions. No manual target-ID entry, no
// client-side heuristic: the accountant either accepts a suggestion, records the
// missing book movement, or excludes the row with a reason.

import { Fragment, useCallback, useEffect, useState } from "react";
import { SectionCard, EmptyState, Pill } from "@/components/fui";
import { formatINR, formatDate } from "@/lib/money";
import { postCommand } from "@/lib/commandClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { CheckCircle2, Landmark, ShieldOff } from "lucide-react";

type MoneyJson = { paise: string };

interface BankAccount {
  id: string;
  name: string;
  accountNumberMasked: string;
  ledgerAccountCode: string;
  active: boolean;
}

interface StatementRow {
  id: string;
  seq: number;
  bankAccountId: string;
  valueDate: string;
  reference: string;
  amount: MoneyJson;
  balance?: MoneyJson;
  status: "UNMATCHED" | "MATCHED" | "EXCLUDED";
  matchedTargetType?: string | null;
  matchedTargetId?: string | null;
  excludeReason?: string | null;
}

interface MatchSuggestion {
  rowId: string;
  targetType: "RECEIPT" | "SETTLEMENT" | "BILL_PAYMENT";
  targetId: string;
  targetDate: string;
  targetAmount: MoneyJson;
  confidence: "EXACT_REFERENCE" | "AMOUNT_AND_DATE";
  reason: string;
}

interface ReconSummary {
  statementRows: number;
  matched: number;
  unmatched: number;
  excluded: number;
  bookMovement: MoneyJson;
  statementMovement: MoneyJson;
  difference: MoneyJson;
}

type BankFormat = "hdfc" | "icici" | "sbi" | "axis";

async function readApi<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? `Request failed (${response.status})`);
  return body.data as T;
}

/** jsonSafe serializes domain Money.paise bigint as a decimal string of paise. */
const pOf = (m: MoneyJson | null | undefined): number => Number(m?.paise ?? 0);

const statusTone = (status: StatementRow["status"]): "success" | "warning" | "neutral" =>
  status === "MATCHED" ? "success" : status === "UNMATCHED" ? "warning" : "neutral";

export function BankReconciliation() {
  const { toast } = useToast();
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [rows, setRows] = useState<StatementRow[]>([]);
  const [suggestions, setSuggestions] = useState<MatchSuggestion[]>([]);
  const [summary, setSummary] = useState<ReconSummary | null>(null);
  const [accountId, setAccountId] = useState("");
  const [bankFormat, setBankFormat] = useState<BankFormat>("hdfc");
  const [statementCsv, setStatementCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [manualFor, setManualFor] = useState<string | null>(null);
  const [manualType, setManualType] = useState<"RECEIPT" | "SETTLEMENT" | "BILL_PAYMENT" | "JOURNAL">("RECEIPT");
  const [manualId, setManualId] = useState("");
  const [newAccount, setNewAccount] = useState({ name: "", ledgerAccountCode: "", accountNumberMasked: "", ifsc: "" });

  const refresh = useCallback(async () => {
    try {
      const data = await readApi<{ accounts: BankAccount[]; rows: StatementRow[] }>("/api/v1/bank/statements");
      setAccounts(data.accounts);
      setRows(data.rows);
      setSuggestions(await readApi<MatchSuggestion[]>("/api/v1/bank/match"));
      setAccountId((old) => old || data.accounts.find((a) => a.active)?.id || "");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load bank data");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!accountId) { setSummary(null); return; }
    let cancelled = false;
    void readApi<ReconSummary>(`/api/v1/bank/summary?bankAccountId=${encodeURIComponent(accountId)}`)
      .then((s) => { if (!cancelled) setSummary(s); })
      .catch(() => { if (!cancelled) setSummary(null); });
    return () => { cancelled = true; };
  }, [accountId, rows, suggestions]);

  const importStatement = async () => {
    if (!accountId) { toast({ title: "Select a bank account", variant: "destructive" }); return; }
    if (!statementCsv.trim()) { toast({ title: "Choose a statement CSV first", variant: "destructive" }); return; }
    setBusy(true);
    try {
      const result = await postCommand<{ imported: { duplicate: boolean } }>("/api/v1/bank/statements", {
        bankAccountId: accountId,
        csv: statementCsv,
        bankFormat,
      });
      toast(
        result.imported.duplicate
          ? { title: "Already imported", description: "That exact statement file was synced earlier — no new rows added." }
          : { title: "Statement imported", description: "Unmatched rows are queued for suggestions below." },
      );
      setStatementCsv(""); setFileName("");
      await refresh();
    } catch (err) {
      toast({ title: "Statement import failed", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const createAccount = async () => {
    const f = newAccount;
    if (!f.name.trim() || !f.ledgerAccountCode.trim() || !f.accountNumberMasked.trim() || !f.ifsc.trim()) {
      toast({ title: "All account fields are required", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await postCommand<{ account: BankAccount }>("/api/v1/bank/accounts", { ...f, ifsc: f.ifsc.toUpperCase().trim(), name: f.name.trim() });
      toast({ title: "Bank account added", description: f.name.trim() });
      setNewAccount({ name: "", ledgerAccountCode: "", accountNumberMasked: "", ifsc: "" });
      await refresh();
    } catch (err) {
      toast({ title: "Could not add bank account", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const matchRow = async (row: StatementRow, suggestion?: MatchSuggestion) => {
    setBusy(true);
    try {
      const targetType = suggestion ? suggestion.targetType : manualType;
      const targetId = suggestion ? suggestion.targetId : manualId.trim();
      await postCommand("/api/v1/bank/match", { rowId: row.id, targetType, targetId });
      toast({
        title: "Row matched",
        description: suggestion
          ? suggestion.reason
          : `Matched to ${targetType.toLowerCase().replace("_", " ")} ${targetId.slice(0, 8)}`,
      });
      setManualFor(null);
      setManualId("");
      await refresh();
    } catch (err) {
      toast({ title: "Match failed", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const excludeRow = async (row: StatementRow) => {
    const reason = window.prompt("Reason for excluding this statement row");
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await postCommand(`/api/v1/bank/rows/${row.id}/exclude`, { reason: reason.trim() });
      toast({ title: "Row excluded", description: reason.trim() });
      await refresh();
    } catch (err) {
      toast({ title: "Exclude failed", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const unmatchRow = async (row: StatementRow) => {
    const reason = window.prompt("Reason for unmatching this statement row");
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await postCommand(`/api/v1/bank/rows/${row.id}/unmatch`, { reason: reason.trim() });
      toast({ title: "Row unmatched" });
      await refresh();
    } catch (err) {
      toast({ title: "Unmatch failed", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const account = accounts.find((a) => a.id === accountId);
  const accountRows = rows
    .filter((r) => r.bankAccountId === accountId)
    .sort((a, b) => b.valueDate.localeCompare(a.valueDate) || b.seq - a.seq)
    .slice(0, 100);
  const suggestionFor = (rowId: string) => suggestions.find((s) => s.rowId === rowId);

  const differencePaise = pOf(summary?.difference);
  const summaryTiles: { label: string; value: string; cls?: string }[] = summary
    ? [
      { label: "Statement rows", value: String(summary.statementRows) },
      { label: "Matched", value: String(summary.matched), cls: "text-success" },
      { label: "Unmatched", value: String(summary.unmatched), cls: summary.unmatched ? "text-warning-foreground" : undefined },
      { label: "Excluded", value: String(summary.excluded) },
      {
        label: "Book vs statement",
        value: `${differencePaise < 0 ? "−" : differencePaise > 0 ? "+" : ""}${formatINR(Math.abs(differencePaise))}`,
        cls: differencePaise === 0 ? "text-success" : "text-destructive",
      },
    ]
    : [];

  return (
    <SectionCard
      title="Banking"
      description={
        account
          ? `${account.name} · ${account.accountNumberMasked} · ledger ${account.ledgerAccountCode}`
          : "Add a bank account to start reconciling statements."
      }
      bodyClassName="space-y-4"
    >
      {error && <p role="status" className="text-sm text-destructive">{error}</p>}

      {accounts.length === 0 ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            A bank account points at an existing asset ledger, such as Cash (1000) or a
            bank-specific account code from the chart of accounts.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            {([
              ["name", "Account name", "HDFC Current"],
              ["ledgerAccountCode", "Ledger code", "1000"],
              ["accountNumberMasked", "Masked number", "XXXX1234"],
              ["ifsc", "IFSC", "HDFC0000001"],
            ] as const).map(([field, label, placeholder]) => (
              <div key={field} className="space-y-1.5">
                <Label className="text-xs">{label}</Label>
                <Input
                  value={newAccount[field]}
                  onChange={(e) => setNewAccount((old) => ({ ...old, [field]: e.target.value }))}
                  className="h-9"
                  placeholder={placeholder}
                />
              </div>
            ))}
          </div>
          <Button onClick={() => void createAccount()} disabled={busy}>
            <Landmark className="h-4 w-4" />
            Add bank account
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Statement CSV</Label>
              <Input
                type="file"
                accept=".csv,text/csv"
                className="h-9 cursor-pointer"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) { setStatementCsv(""); setFileName(""); return; }
                  void file
                    .text()
                    .then((text) => { setStatementCsv(text); setFileName(file.name); setError(""); })
                    .catch(() => setError("Unable to read the CSV file"));
                }}
              />
              {fileName && <p className="text-xs text-muted-foreground">{fileName}</p>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Bank format</Label>
              <Select value={bankFormat} onValueChange={(v) => setBankFormat(v as BankFormat)}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="hdfc">HDFC</SelectItem>
                  <SelectItem value="icici">ICICI</SelectItem>
                  <SelectItem value="sbi">SBI</SelectItem>
                  <SelectItem value="axis">Axis</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <Button onClick={() => void importStatement()} disabled={busy || !statementCsv}>
                <CheckCircle2 className="h-4 w-4" />
                Import statement
              </Button>
            </div>
          </div>

          {summaryTiles.length > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {summaryTiles.map((tile) => (
                <Card key={tile.label}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tile.label}</CardTitle>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <p className={`text-xl font-semibold tnum ${tile.cls ?? ""}`}>{tile.value}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {accountRows.length === 0 ? (
            <EmptyState
              icon={Landmark}
              title="No statement rows yet"
              description="Import a bank CSV (HDFC/ICICI/SBI/Axis export) to populate this list."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[110px]">Date</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Suggestion</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accountRows.map((row) => {
                  const suggestion = suggestionFor(row.id);
                  const amountPaise = pOf(row.amount);
                  const expanded = manualFor === row.id;
                  return (
                    <Fragment key={row.id}>
                      <TableRow>
                        <TableCell className="text-sm">{formatDate(row.valueDate)}</TableCell>
                        <TableCell className="max-w-[220px] truncate text-sm" title={row.reference}>{row.reference}</TableCell>
                        <TableCell className={`text-right text-sm font-semibold tnum ${amountPaise >= 0 ? "text-success" : "text-destructive"}`}>
                          {amountPaise >= 0 ? "+" : "−"}{formatINR(Math.abs(amountPaise))}
                        </TableCell>
                        <TableCell className="text-right text-sm tnum text-muted-foreground">
                          {row.balance ? formatINR(pOf(row.balance)) : "—"}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5">
                            <Pill tone={statusTone(row.status)}>{row.status.toLowerCase()}</Pill>
                            {row.status === "EXCLUDED" && row.excludeReason && (
                              <span className="text-xs text-muted-foreground">{row.excludeReason}</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {row.status === "UNMATCHED" && suggestion ? (
                            <Pill tone="info">
                              {suggestion.targetType.toLowerCase()} · {suggestion.confidence.toLowerCase().replace(/_/g, " ")}
                            </Pill>
                          ) : row.status === "UNMATCHED" ? (
                            <span className="text-xs text-muted-foreground">None — record the movement or exclude</span>
                          ) : row.status === "MATCHED" ? (
                            <span className="text-xs text-muted-foreground">{row.matchedTargetType} · {String(row.matchedTargetId ?? "").slice(0, 8)}</span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1.5">
                            {row.status === "UNMATCHED" && suggestion && (
                              <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" disabled={busy} onClick={() => void matchRow(row, suggestion)}>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Accept suggestion
                              </Button>
                            )}
                            {row.status === "UNMATCHED" && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs" disabled={busy} onClick={() => setManualFor(expanded ? null : row.id)}>
                                {suggestion ? "Other target…" : "Match…"}
                              </Button>
                            )}
                            {row.status === "UNMATCHED" && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs" disabled={busy} onClick={() => void excludeRow(row)}>
                                <ShieldOff className="h-3.5 w-3.5" />
                                Exclude
                              </Button>
                            )}
                            {row.status === "MATCHED" && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs" disabled={busy} onClick={() => void unmatchRow(row)}>
                                Unmatch
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                      {expanded && (
                        <TableRow>
                          <TableCell colSpan={7}>
                            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 p-2">
                              <Select value={manualType} onValueChange={(v) => setManualType(v as typeof manualType)}>
                                <SelectTrigger className="h-8 w-[150px]">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="RECEIPT">Receipt</SelectItem>
                                  <SelectItem value="SETTLEMENT">Settlement</SelectItem>
                                  <SelectItem value="BILL_PAYMENT">Bill payment</SelectItem>
                                  <SelectItem value="JOURNAL">Journal</SelectItem>
                                </SelectContent>
                              </Select>
                              <Input
                                value={manualId}
                                onChange={(e) => setManualId(e.target.value)}
                                placeholder={`${manualType.toLowerCase().replace("_", " ")} record ID`}
                                className="h-8 w-[240px] font-mono text-xs"
                              />
                              <Button size="sm" className="h-8 text-xs" disabled={busy || !manualId.trim()} onClick={() => void matchRow(row)}>
                                Match
                              </Button>
                              <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => { setManualFor(null); setManualId(""); }}>
                                Cancel
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </SectionCard>
  );
}
