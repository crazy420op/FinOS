"use client";

import { useCallback, useEffect, useState } from "react";
import { SectionCard } from "@/components/fui";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { useStore } from "@/lib/store";

interface AuditRow { id: string; at: string; actorId?: string; action: string; targetType: string; targetId: string; reason?: string }
interface BankAccount { id: string; name: string; accountNumberMasked: string }
interface StatementRow { id: string; valueDate: string; reference: string; amount: string | { paise: string }; status: string }
interface BankState { accounts: BankAccount[]; rows: StatementRow[] }
interface MatchSuggestion { rowId: string; targetType: string; targetId: string; confidence: string; reason: string }
interface Period { periodKey: string; status: string }

async function readApi<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? `Request failed (${response.status})`);
  return body.data as T;
}
function csrfToken(): string { return document.cookie.split("; ").find((part) => part.startsWith("finos_csrf="))?.slice(11) ?? ""; }

export function Operations() {
  const business = useStore((state) => state.business);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [bank, setBank] = useState<BankState>({ accounts: [], rows: [] });
  const [suggestions, setSuggestions] = useState<MatchSuggestion[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodReason, setPeriodReason] = useState("");
  const [accountId, setAccountId] = useState("");
  const [rowsJson, setRowsJson] = useState("[]");
  const [statementCsv, setStatementCsv] = useState("");
  const [bankFormat, setBankFormat] = useState<"hdfc" | "icici" | "sbi" | "axis">("hdfc");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [targetType, setTargetType] = useState("RECEIPT");
  const [newAccount, setNewAccount] = useState({ name: "", ledgerAccountCode: "", accountNumberMasked: "", ifsc: "" });
  const refresh = useCallback(async () => {
    try {
      const [auditRows, bankState, periodRows, matchSuggestions] = await Promise.all([readApi<AuditRow[]>("/api/v1/audit"), readApi<BankState>("/api/v1/bank/statements"), readApi<Period[]>("/api/v1/periods"), readApi<MatchSuggestion[]>("/api/v1/bank/match")]);
      setAudit(auditRows.slice().reverse()); setBank(bankState);
      setSuggestions(matchSuggestions);
      setPeriods(periodRows);
      setAccountId((old) => old || bankState.accounts[0]?.id || ""); setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to load operations"); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const importRows = async () => {
    setBusy(true);
    try {
      const rows = statementCsv ? undefined : JSON.parse(rowsJson);
      if (!statementCsv && (!Array.isArray(rows) || !rows.length)) throw new Error("Choose a CSV file or enter statement rows");
      const response = await fetch("/api/v1/bank/statements", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrfToken() }, body: JSON.stringify({ bankAccountId: accountId, rows, csv: statementCsv || undefined, bankFormat }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? "Statement import failed");
      setRowsJson("[]"); setStatementCsv(""); await refresh(); setMessage("Statement imported");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Statement import failed"); }
    finally { setBusy(false); }
  };
  const changeMatch = async (row: StatementRow, action: "match" | "exclude" | "unmatch", suggestion?: MatchSuggestion) => {
    setBusy(true);
    try {
      const path = action === "match" ? "/api/v1/bank/match" : `/api/v1/bank/rows/${row.id}/${action}`;
      const payload = action === "match" ? { rowId: row.id, targetType: suggestion?.targetType ?? targetType, targetId: suggestion?.targetId ?? targetId } : { reason: "Reviewed in Operations" };
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrfToken() }, body: JSON.stringify(payload) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? `Unable to ${action} row`);
      await refresh(); setMessage(`Row ${action} complete`);
    } catch (error) { setMessage(error instanceof Error ? error.message : `Unable to ${action} row`); }
    finally { setBusy(false); }
  };
  const createAccount = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/v1/bank/accounts", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrfToken() }, body: JSON.stringify(newAccount) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? "Bank account creation failed");
      setNewAccount({ name: "", ledgerAccountCode: "", accountNumberMasked: "", ifsc: "" }); await refresh();
      setMessage("Bank account created");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Bank account creation failed"); }
    finally { setBusy(false); }
  };
  const changePeriod = async (period: Period, action: "close" | "reopen") => {
    setBusy(true);
    try {
      if (!periodReason.trim()) throw new Error("Enter a reason for the period change");
      const response = await fetch(`/api/v1/periods/${period.periodKey}/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrfToken() }, body: JSON.stringify({ reason: periodReason }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? `Period ${action} failed`);
      await refresh(); setPeriodReason(""); setMessage(`Period ${period.periodKey} ${action} complete`);
    } catch (error) { setMessage(error instanceof Error ? error.message : `Period ${action} failed`); }
    finally { setBusy(false); }
  };
  return <div className="space-y-4">
    <div><h1 className="text-xl font-semibold">Operations</h1><p className="text-sm text-muted-foreground">Audit events and bank statement records for {business.name}.</p></div>
    {message && <p role="status" className="text-sm">{message}</p>}
    <SectionCard title="Bank statements" description={`${bank.rows.length} imported rows`}>
      {bank.accounts.length ? <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="bank-account">Bank account</Label><select id="bank-account" className="h-9 w-full rounded-md border bg-background px-2" value={accountId} onChange={(event) => setAccountId(event.target.value)}>{bank.accounts.map((account) => <option key={account.id} value={account.id}>{account.name} {account.accountNumberMasked}</option>)}</select></div>
        <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="bank-format">CSV format</Label><select id="bank-format" className="h-9 w-full rounded-md border bg-background px-2" value={bankFormat} onChange={(event) => setBankFormat(event.target.value as typeof bankFormat)}>{["hdfc", "icici", "sbi", "axis"].map((format) => <option key={format} value={format}>{format.toUpperCase()}</option>)}</select></div><div><Label htmlFor="bank-csv">Statement CSV</Label><Input id="bank-csv" type="file" accept=".csv,text/csv" onChange={(event) => { const file = event.target.files?.[0]; if (file) void file.text().then(setStatementCsv).catch(() => setMessage("Unable to read CSV file")); }} /></div></div>
        <div className="space-y-1"><Label htmlFor="statement-rows">Rows JSON</Label><Textarea id="statement-rows" rows={4} value={rowsJson} onChange={(event) => setRowsJson(event.target.value)} placeholder='[{"valueDate":"2026-11-06","reference":"UTR123","amount":"100.00"}]' /></div>
        <Button disabled={busy} onClick={importRows}>Import rows</Button>
        <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="match-type">Match target type</Label><select id="match-type" className="h-9 w-full rounded-md border bg-background px-2" value={targetType} onChange={(event) => setTargetType(event.target.value)}>{["RECEIPT", "SETTLEMENT", "BILL_PAYMENT", "JOURNAL"].map((type) => <option key={type}>{type}</option>)}</select></div><div><Label htmlFor="match-id">Target ID</Label><Input id="match-id" value={targetId} onChange={(event) => setTargetId(event.target.value)} /></div></div>
      </div> : <div className="space-y-2"><p className="text-sm text-muted-foreground">Configure a bank account before importing a statement.</p><div className="grid gap-2 sm:grid-cols-2">{(["name", "ledgerAccountCode", "accountNumberMasked", "ifsc"] as const).map((field) => <div key={field}><Label htmlFor={field}>{field}</Label><Input id={field} value={newAccount[field]} onChange={(event) => setNewAccount((old) => ({ ...old, [field]: event.target.value }))} /></div>)}</div><Button disabled={busy} onClick={createAccount}>Create bank account</Button></div>}
      <div className="mt-4 space-y-2">{bank.rows.slice(-25).reverse().map((row) => { const suggestion = suggestions.find((item) => item.rowId === row.id); return <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"><span>{row.valueDate} · {row.reference}{suggestion && <span className="block text-xs text-muted-foreground">Suggested: {suggestion.targetType} · {suggestion.confidence} · {suggestion.reason}</span>}</span><span>{typeof row.amount === "string" ? row.amount : row.amount.paise} · {row.status}</span><span className="flex gap-1">{row.status === "UNMATCHED" ? <><Button size="sm" variant="outline" disabled={busy || (!suggestion && !targetId)} onClick={() => void changeMatch(row, "match", suggestion)}>{suggestion ? "Accept suggestion" : "Match"}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void changeMatch(row, "exclude")}>Exclude</Button></> : row.status === "MATCHED" ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void changeMatch(row, "unmatch")}>Unmatch</Button> : null}</span></div>; })}</div>
    </SectionCard>
    <SectionCard title="Audit log" description={`${audit.length} recorded events`}>
      <div className="max-h-96 space-y-2 overflow-y-auto">{audit.slice(0, 50).map((row) => <div key={row.id} className="border-b py-2 text-sm"><span className="font-medium">{row.action}</span> · {row.targetType} {row.targetId}<div className="text-xs text-muted-foreground">{row.at} · actor {row.actorId ?? "system"}{row.reason ? ` · ${row.reason}` : ""}</div></div>)}</div>
      {!audit.length && <p className="text-sm text-muted-foreground">No audit events are available.</p>}
    </SectionCard>
    <SectionCard title="Accounting periods" description="Close and reopen with a recorded reason">
      <div className="mb-3"><Label htmlFor="period-reason">Reason</Label><Input id="period-reason" value={periodReason} onChange={(event) => setPeriodReason(event.target.value)} /></div>
      <div className="space-y-2">{periods.map((period) => <div key={period.periodKey} className="flex items-center justify-between gap-2 border-b py-2 text-sm"><span>{period.periodKey} · {period.status}</span><Button size="sm" variant="outline" disabled={busy} onClick={() => void changePeriod(period, period.status === "CLOSED" ? "reopen" : "close")}>{period.status === "CLOSED" ? "Reopen" : "Close"}</Button></div>)}</div>
    </SectionCard>
  </div>;
}
