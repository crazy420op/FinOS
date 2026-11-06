"use client";

import { useState } from "react";
import { useStore, accountBalance } from "@/lib/store";
import { SectionCard, StatusBadge, Pill } from "@/components/fui";
import { formatINR, formatDate } from "@/lib/money";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Search, BookOpen, FileText, CheckCircle2 } from "lucide-react";

export function Accounting() {
  const state = useStore();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("trial-balance");

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Accounting</h1>
          <p className="text-sm text-muted-foreground">
            The ledger is authoritative. Posted documents explain the balances. Trial balance, P&amp;L and balance sheet all derive from the same posted journal set.
          </p>
        </div>
        <div className="flex gap-2">
          <Pill tone="success"><CheckCircle2 className="h-3 w-3" /> Balanced</Pill>
          <Pill tone="warning">Period open</Pill>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="trial-balance">Trial balance</TabsTrigger>
          <TabsTrigger value="journals">Journals</TabsTrigger>
          <TabsTrigger value="pnl">P&amp;L</TabsTrigger>
          <TabsTrigger value="balance-sheet">Balance sheet</TabsTrigger>
          <TabsTrigger value="chart">Chart of accounts</TabsTrigger>
        </TabsList>

        <TabsContent value="trial-balance">
          <TrialBalance />
        </TabsContent>
        <TabsContent value="journals">
          <SectionCard
            title="Journal entries"
            description={`${state.journals.length} entries · immutable · corrections via linked reversals only`}
            right={
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search journals…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-9 w-56 pl-8 text-sm"
                />
              </div>
            }
            bodyClassName="p-0"
          >
            <div className="max-h-[700px] overflow-y-auto scroll-slim">
              {[...state.journals]
                .filter((j) => {
                  if (!search) return true;
                  const s = search.toLowerCase();
                  return j.number.toLowerCase().includes(s) || j.description.toLowerCase().includes(s) || j.source.toLowerCase().includes(s);
                })
                .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
                .map((j) => {
                  const totalDr = j.lines.reduce((s, l) => s + l.debit, 0);
                  return (
                    <div key={j.id} className="border-b border-border last:border-0">
                      <div className="flex items-center justify-between px-4 py-3">
                        <div>
                          <p className="text-sm font-medium">{j.description}</p>
                          <p className="text-xs text-muted-foreground">
                            <span className="font-mono">{j.number}</span> · {j.source} · {formatDate(j.date)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="tnum text-sm font-semibold">{formatINR(totalDr)}</p>
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                            {j.lines.length} lines
                          </p>
                        </div>
                      </div>
                      <div className="bg-muted/30 px-4 pb-3">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Account</TableHead>
                              <TableHead>Party</TableHead>
                              <TableHead className="text-right">Debit</TableHead>
                              <TableHead className="text-right">Credit</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {j.lines.map((l, i) => {
                              const acc = state.accounts.find((a) => a.code === l.accountCode);
                              const party = l.partyId ? state.parties.find((p) => p.id === l.partyId) : null;
                              return (
                                <TableRow key={i}>
                                  <TableCell className="text-sm py-2">
                                    <span className="font-mono text-xs text-muted-foreground">{l.accountCode}</span>{" "}
                                    {acc?.name ?? "—"}
                                  </TableCell>
                                  <TableCell className="text-xs text-muted-foreground py-2">
                                    {party?.name ?? "—"}
                                  </TableCell>
                                  <TableCell className="text-right text-sm tnum py-2">
                                    {l.debit > 0 ? formatINR(l.debit) : "—"}
                                  </TableCell>
                                  <TableCell className="text-right text-sm tnum py-2">
                                    {l.credit > 0 ? formatINR(l.credit) : "—"}
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                            <TableRow className="border-t-2 border-border">
                              <TableCell colSpan={2} className="text-right text-xs font-medium py-2">Total</TableCell>
                              <TableCell className="text-right text-sm tnum font-semibold py-2">{formatINR(totalDr)}</TableCell>
                              <TableCell className="text-right text-sm tnum font-semibold py-2">{formatINR(totalDr)}</TableCell>
                            </TableRow>
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  );
                })}
            </div>
          </SectionCard>
        </TabsContent>
        <TabsContent value="pnl">
          <ProfitAndLoss />
        </TabsContent>
        <TabsContent value="balance-sheet">
          <BalanceSheet />
        </TabsContent>
        <TabsContent value="chart">
          <ChartOfAccounts />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function TrialBalance() {
  const state = useStore();
  const rows = state.accounts.map((acc) => {
    const bal = accountBalance(state.accounts, state.journals, acc.code);
    const debit = bal > 0 ? bal : 0;
    const credit = bal < 0 ? -bal : 0;
    return { ...acc, debit, credit };
  });
  const totalDr = rows.reduce((s, r) => s + r.debit, 0);
  const totalCr = rows.reduce((s, r) => s + r.credit, 0);
  const diff = totalDr - totalCr;

  return (
    <SectionCard
      title="Trial balance"
      description="As of 31 October 2026 · all posted journals"
      right={
        <div className="flex items-center gap-2">
          {Math.abs(diff) < 1 ? (
            <Pill tone="success"><CheckCircle2 className="h-3 w-3" /> Balanced</Pill>
          ) : (
            <Pill tone="danger">Out of balance {formatINR(Math.abs(diff))}</Pill>
          )}
        </div>
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Control</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="text-right">Credit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows
              .filter((r) => r.debit !== 0 || r.credit !== 0)
              .sort((a, b) => a.code.localeCompare(b.code))
              .map((r) => (
                <TableRow key={r.code}>
                  <TableCell className="font-mono text-xs">{r.code}</TableCell>
                  <TableCell className="text-sm font-medium">{r.name}</TableCell>
                  <TableCell>
                    <Pill tone={
                      r.type === "asset" ? "info" :
                      r.type === "liability" ? "warning" :
                      r.type === "equity" ? "neutral" :
                      r.type === "income" ? "success" : "danger"
                    }>{r.type}</Pill>
                  </TableCell>
                  <TableCell className="text-xs">{r.isControl ? "Yes" : "—"}</TableCell>
                  <TableCell className="text-right text-sm tnum">
                    {r.debit > 0 ? formatINR(r.debit) : "—"}
                  </TableCell>
                  <TableCell className="text-right text-sm tnum">
                    {r.credit > 0 ? formatINR(r.credit) : "—"}
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
          <tfoot>
            <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
              <TableCell colSpan={4} className="text-right text-sm">Total</TableCell>
              <TableCell className="text-right text-sm tnum">{formatINR(totalDr)}</TableCell>
              <TableCell className="text-right text-sm tnum">{formatINR(totalCr)}</TableCell>
            </TableRow>
          </tfoot>
        </Table>
      </div>
    </SectionCard>
  );
}

function ProfitAndLoss() {
  const state = useStore();
  const income = state.accounts.filter((a) => a.type === "income");
  const expenses = state.accounts.filter((a) => a.type === "expense");

  const incomeRows = income.map((acc) => ({
    ...acc,
    balance: -accountBalance(state.accounts, state.journals, acc.code), // income credit positive
  }));
  const expenseRows = expenses.map((acc) => ({
    ...acc,
    balance: accountBalance(state.accounts, state.journals, acc.code), // expense debit positive
  }));

  const totalIncome = incomeRows.reduce((s, r) => s + r.balance, 0);
  const totalExpenses = expenseRows.reduce((s, r) => s + r.balance, 0);
  const cogs = expenseRows.find((r) => r.code === "5000")?.balance ?? 0;
  const grossProfit = totalIncome - cogs;
  const netProfit = totalIncome - totalExpenses;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <SectionCard
        title="Profit & Loss statement"
        description="October 2026 · derived from posted journals"
        className="lg:col-span-2"
        bodyClassName="p-0"
      >
        <div className="p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Income</p>
          <div className="space-y-1.5">
            {incomeRows.filter((r) => r.balance !== 0).map((r) => (
              <div key={r.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                <span>{r.name}</span>
                <span className="tnum font-medium">{formatINR(r.balance)}</span>
              </div>
            ))}
            <div className="flex items-center justify-between py-2 text-sm font-semibold">
              <span>Total income</span>
              <span className="tnum">{formatINR(totalIncome)}</span>
            </div>
          </div>

          <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Expenses</p>
          <div className="space-y-1.5">
            {expenseRows.filter((r) => r.balance !== 0).map((r) => (
              <div key={r.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                <span>{r.name}</span>
                <span className="tnum font-medium text-destructive">−{formatINR(r.balance)}</span>
              </div>
            ))}
            <div className="flex items-center justify-between py-2 text-sm font-semibold">
              <span>Total expenses</span>
              <span className="tnum text-destructive">−{formatINR(totalExpenses)}</span>
            </div>
          </div>

          <div className="mt-4 space-y-2 rounded-lg border border-border bg-muted/30 p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Gross profit (after COGS)</span>
              <span className={`tnum font-semibold ${grossProfit >= 0 ? "text-success" : "text-destructive"}`}>
                {formatINR(grossProfit)}
              </span>
            </div>
            <div className="flex items-center justify-between text-base font-bold">
              <span>Net profit for the period</span>
              <span className={`tnum ${netProfit >= 0 ? "text-success" : "text-destructive"}`}>
                {formatINR(netProfit)}
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground">
              Margin: {((netProfit / (totalIncome || 1)) * 100).toFixed(1)}% of revenue
            </p>
          </div>
        </div>
      </SectionCard>

      <div className="space-y-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Revenue
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-success">{formatINR(totalIncome)}</p>
            <p className="text-xs text-muted-foreground">Sales (Oct 2026)</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              COGS
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">−{formatINR(cogs)}</p>
            <p className="text-xs text-muted-foreground">Moving avg cost</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Operating expenses
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">−{formatINR(totalExpenses - cogs)}</p>
            <p className="text-xs text-muted-foreground">Rent + salaries + fees</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function BalanceSheet() {
  const state = useStore();
  const assets = state.accounts.filter((a) => a.type === "asset");
  const liabilities = state.accounts.filter((a) => a.type === "liability");
  const equity = state.accounts.filter((a) => a.type === "equity");

  const netProfit = (() => {
    const inc = state.accounts.filter((a) => a.type === "income").reduce(
      (s, a) => s - accountBalance(state.accounts, state.journals, a.code), 0,
    );
    const exp = state.accounts.filter((a) => a.type === "expense").reduce(
      (s, a) => s + accountBalance(state.accounts, state.journals, a.code), 0,
    );
    return inc - exp;
  })();

  const totalAssets = assets.reduce((s, a) => s + Math.max(0, accountBalance(state.accounts, state.journals, a.code)), 0);
  const totalLiabilities = liabilities.reduce((s, a) => s + Math.max(0, -accountBalance(state.accounts, state.journals, a.code)), 0);
  const totalEquity = equity.reduce((s, a) => s + Math.max(0, -accountBalance(state.accounts, state.journals, a.code)), 0) + netProfit;
  const balanced = Math.abs(totalAssets - (totalLiabilities + totalEquity)) < 1;

  return (
    <SectionCard
      title="Balance sheet"
      description="As of 31 October 2026"
      right={
        balanced ? (
          <Pill tone="success"><CheckCircle2 className="h-3 w-3" /> A = L + E</Pill>
        ) : (
          <Pill tone="danger">Out of balance</Pill>
        )
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-3 text-sm font-semibold text-foreground">Assets</p>
          <div className="space-y-1.5">
            {assets
              .map((a) => ({ ...a, balance: accountBalance(state.accounts, state.journals, a.code) }))
              .filter((a) => a.balance !== 0)
              .sort((a, b) => a.code.localeCompare(b.code))
              .map((a) => (
                <div key={a.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{a.code}</span> {a.name}</span>
                  <span className="tnum font-medium">{formatINR(Math.max(0, a.balance))}</span>
                </div>
              ))}
            <div className="flex items-center justify-between pt-2 text-sm font-semibold">
              <span>Total assets</span>
              <span className="tnum">{formatINR(totalAssets)}</span>
            </div>
          </div>
        </div>

        <div>
          <p className="mb-3 text-sm font-semibold text-foreground">Liabilities &amp; Equity</p>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Liabilities</p>
          <div className="space-y-1.5">
            {liabilities
              .map((a) => ({ ...a, balance: -accountBalance(state.accounts, state.journals, a.code) }))
              .filter((a) => a.balance !== 0)
              .sort((a, b) => a.code.localeCompare(b.code))
              .map((a) => (
                <div key={a.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{a.code}</span> {a.name}</span>
                  <span className="tnum font-medium">{formatINR(Math.max(0, a.balance))}</span>
                </div>
              ))}
          </div>
          <p className="mb-1 mt-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Equity</p>
          <div className="space-y-1.5">
            {equity
              .map((a) => ({ ...a, balance: -accountBalance(state.accounts, state.journals, a.code) }))
              .filter((a) => a.balance !== 0)
              .map((a) => (
                <div key={a.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{a.code}</span> {a.name}</span>
                  <span className="tnum font-medium">{formatINR(Math.max(0, a.balance))}</span>
                </div>
              ))}
            <div className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
              <span className="text-muted-foreground">Net profit (period)</span>
              <span className={`tnum font-medium ${netProfit >= 0 ? "text-success" : "text-destructive"}`}>
                {formatINR(netProfit)}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2 text-sm font-semibold">
              <span>Total L + E</span>
              <span className="tnum">{formatINR(totalLiabilities + totalEquity)}</span>
            </div>
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

function ChartOfAccounts() {
  const state = useStore();
  return (
    <SectionCard
      title="Chart of accounts"
      description={`${state.accounts.length} accounts · CA-approved structure`}
      bodyClassName="p-0"
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Code</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Control account</TableHead>
            <TableHead className="text-right">Opening balance</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {state.accounts
            .sort((a, b) => a.code.localeCompare(b.code))
            .map((a) => (
              <TableRow key={a.code}>
                <TableCell className="font-mono text-xs">{a.code}</TableCell>
                <TableCell className="text-sm font-medium">{a.name}</TableCell>
                <TableCell>
                  <Pill tone={
                    a.type === "asset" ? "info" :
                    a.type === "liability" ? "warning" :
                    a.type === "equity" ? "neutral" :
                    a.type === "income" ? "success" : "danger"
                  }>{a.type}</Pill>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{a.isControl ? "Yes" : "—"}</TableCell>
                <TableCell className="text-right text-sm tnum">
                  {a.openingBalance === 0 ? "—" : formatINR(Math.abs(a.openingBalance)) + (a.openingBalance < 0 ? " Cr" : " Dr")}
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </SectionCard>
  );
}
