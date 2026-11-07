"use client";

import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { SectionCard, Pill } from "@/components/fui";
import { formatINR, formatDate } from "@/lib/money";
import {
  monthEnd,
  monthStart,
  periodLabel,
  paise,
  formatWireINR,
  usePeriodOptions,
  useReport,
  type WireBalanceSheet,
  type WireIncomeStatement,
  type WireTrialBalance,
} from "@/lib/client/reports";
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
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DataPagination, useDataPagination } from "@/components/ui/data-pagination";
import { Search, CheckCircle2 } from "lucide-react";

// ---------------------------------------------------------------------------
// Shared report plumbing (period selection, loading/error states)
// ---------------------------------------------------------------------------

const typePillTone: Record<string, "info" | "warning" | "neutral" | "success" | "danger"> = {
  ASSET: "info",
  LIABILITY: "warning",
  EQUITY: "neutral",
  INCOME: "success",
  EXPENSE: "danger",
};

function controlLabel(control: string | null): string {
  if (!control) return "—";
  return control.toLowerCase().replace(/_/g, " ");
}

function ReportError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="status" className="flex flex-col items-start gap-2">
      <p className="text-sm text-destructive">Report failed to load: {message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

function ReportSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-6 w-full" style={{ width: `${95 - i * 7}%` }} />
      ))}
    </div>
  );
}

function PeriodPicker({ period, onChange }: { period: string; onChange: (period: string) => void }) {
  const { options, error } = usePeriodOptions(period);
  return (
    <div className="flex flex-col items-end gap-1">
      <select
        value={period}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
        aria-label="Accounting period"
      >
        {options.map((o) => (
          <option key={o.periodKey} value={o.periodKey}>
            {o.periodKey}
            {o.status ? ` · ${o.status.toLowerCase()}` : ""}
            {o.derived ? " · derived" : ""}
          </option>
        ))}
      </select>
      {error && <span className="text-[10px] text-muted-foreground">{error}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Accounting module
// ---------------------------------------------------------------------------

export function Accounting() {
  const state = useStore();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("trial-balance");

  const period = state.selectedPeriod;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Accounting</h1>
          <p className="text-sm text-muted-foreground">
            The ledger is authoritative. Posted documents explain the balances. Trial balance, P&amp;L and balance sheet are served by the ReportService for {periodLabel(period)}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PeriodPicker period={period} onChange={state.setPeriod} />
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
          <TrialBalanceReport period={period} />
        </TabsContent>
        <TabsContent value="journals">
          <Journals search={search} onSearchChange={setSearch} />
        </TabsContent>
        <TabsContent value="pnl">
          <ProfitAndLossReport period={period} />
        </TabsContent>
        <TabsContent value="balance-sheet">
          <BalanceSheetReport period={period} />
        </TabsContent>
        <TabsContent value="chart">
          <ChartOfAccountsReport period={period} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trial balance — GET /api/v1/reports/trial-balance?to=<month end>
// ---------------------------------------------------------------------------

function TrialBalanceReport({ period }: { period: string }) {
  const to = monthEnd(period);
  const { data, loading, error, reload } = useReport<WireTrialBalance>(
    `/api/v1/reports/trial-balance?to=${to}`,
  );

  const rows = (data?.accounts ?? [])
    .filter((r) => paise(r.debitTotal) !== 0 || paise(r.creditTotal) !== 0)
    .sort((a, b) => a.account.code.localeCompare(b.account.code));

  return (
    <SectionCard
      title="Trial balance"
      description={`As of ${formatDate(to)} · served by the ReportService`}
      right={
        <div className="flex items-center gap-2">
          {error ? (
            <Pill tone="danger">Fetch error</Pill>
          ) : data?.balanced ? (
            <Pill tone="success"><CheckCircle2 className="h-3 w-3" /> Balanced</Pill>
          ) : data ? (
            <Pill tone="danger">Out of balance</Pill>
          ) : null}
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
            {loading && (
              <TableRow>
                <TableCell colSpan={6}>
                  <ReportSkeleton />
                </TableCell>
              </TableRow>
            )}
            {error && (
              <TableRow>
                <TableCell colSpan={6}>
                  <ReportError message={error} onRetry={reload} />
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && data && rows.map((r) => (
              <TableRow key={r.account.code}>
                <TableCell className="font-mono text-xs">{r.account.code}</TableCell>
                <TableCell className="text-sm font-medium">{r.account.name}</TableCell>
                <TableCell>
                  <Pill tone={typePillTone[r.account.type] ?? "neutral"}>{r.account.type.toLowerCase()}</Pill>
                </TableCell>
                <TableCell className="text-xs">{controlLabel(r.account.control)}</TableCell>
                <TableCell className="text-right text-sm tnum">
                  {paise(r.debitTotal) > 0 ? formatWireINR(r.debitTotal) : "—"}
                </TableCell>
                <TableCell className="text-right text-sm tnum">
                  {paise(r.creditTotal) > 0 ? formatWireINR(r.creditTotal) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {!loading && !error && data && (
            <tfoot>
              <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                <TableCell colSpan={4} className="text-right text-sm">Total</TableCell>
                <TableCell className="text-right text-sm tnum">{formatWireINR(data.totalDebit)}</TableCell>
                <TableCell className="text-right text-sm tnum">{formatWireINR(data.totalCredit)}</TableCell>
              </TableRow>
            </tfoot>
          )}
        </Table>
      </div>
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Journals (document listing, not recomputed report totals)
// ---------------------------------------------------------------------------

function Journals({ search, onSearchChange }: { search: string; onSearchChange: (v: string) => void }) {
  const state = useStore();
  const journals = useMemo(
    () =>
      [...state.journals]
        .filter((j) => {
          if (!search) return true;
          const s = search.toLowerCase();
          return j.number.toLowerCase().includes(s) || j.description.toLowerCase().includes(s) || j.source.toLowerCase().includes(s);
        })
        .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)),
    [state.journals, search],
  );
  // Pagination limits the displayed journal entries only; the entry count in
  // the card description stays the full store total.
  const pagination = useDataPagination(journals, `${search}-${state.journals.length}`);
  const visibleJournals = pagination.visible;
  return (
    <SectionCard
      title="Journal entries"
      description={`${state.journals.length} entries · immutable · corrections via linked reversals only`}
      right={
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search journals…"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="h-9 w-56 pl-8 text-sm"
          />
        </div>
      }
      bodyClassName="p-0"
    >
      <div className="max-h-[700px] overflow-y-auto scroll-slim">
        {visibleJournals.map((j) => {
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
      {pagination.total > 0 && (
        <DataPagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          onPageChange={pagination.setPage}
          onPageSizeChange={pagination.setPageSize}
        />
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// P&L — GET /api/v1/reports/profit-loss?from=&to=
// ---------------------------------------------------------------------------

function ProfitAndLossReport({ period }: { period: string }) {
  const from = monthStart(period);
  const to = monthEnd(period);
  const { data, loading, error, reload } = useReport<WireIncomeStatement>(
    `/api/v1/reports/profit-loss?from=${from}&to=${to}`,
  );

  if (loading || error) {
    return (
      <SectionCard
        title="Profit & Loss statement"
        description={`${formatDate(from)} → ${formatDate(to)} · served by the ReportService`}
        bodyClassName="p-0"
      >
        <div className="p-4">
          {error ? <ReportError message={error} onRetry={reload} /> : <ReportSkeleton rows={7} />}
        </div>
      </SectionCard>
    );
  }
  if (!data) return null;

  const totalIncome = paise(data.totalIncome);
  const totalExpenses = paise(data.totalExpenses);
  const netProfit = paise(data.netProfit);
  const cogsRow = data.expenses.find((r) => r.account.code === "5000");
  const cogs = cogsRow ? paise(cogsRow.balance) : 0;
  const grossProfit = totalIncome - cogs;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <SectionCard
        title="Profit & Loss statement"
        description={`${formatDate(from)} → ${formatDate(to)} · served by the ReportService`}
        className="lg:col-span-2"
        bodyClassName="p-0"
      >
        <div className="p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Income</p>
          <div className="space-y-1.5">
            {data.income
              .filter((r) => paise(r.creditTotal) !== 0 || paise(r.debitTotal) !== 0)
              .sort((a, b) => a.account.code.localeCompare(b.account.code))
              .map((r) => (
                <div key={r.account.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span>{r.account.name}</span>
                  <span className="tnum font-medium">{formatWireINR(r.creditTotal)}</span>
                </div>
              ))}
            <div className="flex items-center justify-between py-2 text-sm font-semibold">
              <span>Total income</span>
              <span className="tnum">{formatWireINR(data.totalIncome)}</span>
            </div>
          </div>

          <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Expenses</p>
          <div className="space-y-1.5">
            {data.expenses
              .filter((r) => paise(r.debitTotal) !== 0 || paise(r.creditTotal) !== 0)
              .sort((a, b) => a.account.code.localeCompare(b.account.code))
              .map((r) => (
                <div key={r.account.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span>{r.account.name}</span>
                  <span className="tnum font-medium text-destructive">−{formatWireINR(r.debitTotal)}</span>
                </div>
              ))}
            <div className="flex items-center justify-between py-2 text-sm font-semibold">
              <span>Total expenses</span>
              <span className="tnum text-destructive">−{formatWireINR(data.totalExpenses)}</span>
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
                {formatWireINR(data.netProfit)}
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
            <p className="text-2xl font-semibold tnum text-success">{formatWireINR(data.totalIncome)}</p>
            <p className="text-xs text-muted-foreground">{periodLabel(period)} income</p>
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
            <p className="text-xs text-muted-foreground">Non-COGS expenses</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Balance sheet — GET /api/v1/reports/balance-sheet?to=
// ---------------------------------------------------------------------------

function BalanceSheetReport({ period }: { period: string }) {
  const asOf = monthEnd(period);
  const { data, loading, error, reload } = useReport<WireBalanceSheet>(
    `/api/v1/reports/balance-sheet?to=${asOf}`,
  );

  if (loading || error) {
    return (
      <SectionCard
        title="Balance sheet"
        description={`As of ${formatDate(asOf)} · served by the ReportService`}
        right={error ? <ReportError message={error} onRetry={reload} /> : null}
      >
        {error ? null : <ReportSkeleton />}
      </SectionCard>
    );
  }
  if (!data) return null;

  return (
    <SectionCard
      title="Balance sheet"
      description={`As of ${formatDate(data.asOf || asOf)} · served by the ReportService`}
      right={
        data.balanced ? (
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
            {data.assets
              .filter((a) => paise(a.balance) !== 0)
              .sort((a, b) => a.account.code.localeCompare(b.account.code))
              .map((a) => (
                <div key={a.account.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{a.account.code}</span> {a.account.name}</span>
                  <span className="tnum font-medium">{formatINR(paise(a.balance))}</span>
                </div>
              ))}
            <div className="flex items-center justify-between pt-2 text-sm font-semibold">
              <span>Total assets</span>
              <span className="tnum">{formatWireINR(data.totalAssets)}</span>
            </div>
          </div>
        </div>

        <div>
          <p className="mb-3 text-sm font-semibold text-foreground">Liabilities &amp; Equity</p>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Liabilities</p>
          <div className="space-y-1.5">
            {data.liabilities
              .filter((a) => paise(a.balance) !== 0)
              .sort((a, b) => a.account.code.localeCompare(b.account.code))
              .map((a) => (
                <div key={a.account.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{a.account.code}</span> {a.account.name}</span>
                  <span className="tnum font-medium">{formatINR(-paise(a.balance))}</span>
                </div>
              ))}
          </div>
          <p className="mb-1 mt-3 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Equity</p>
          <div className="space-y-1.5">
            {data.equity
              .filter((a) => paise(a.balance) !== 0)
              .map((a) => (
                <div key={a.account.code} className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
                  <span><span className="font-mono text-xs text-muted-foreground">{a.account.code}</span> {a.account.name}</span>
                  <span className="tnum font-medium">{formatINR(-paise(a.balance))}</span>
                </div>
              ))}
            <div className="flex items-center justify-between border-b border-border/50 pb-1.5 text-sm">
              <span className="text-muted-foreground">Current earnings (open)</span>
              <span className={`tnum font-medium ${paise(data.currentEarnings) >= 0 ? "text-success" : "text-destructive"}`}>
                {formatWireINR(data.currentEarnings)}
              </span>
            </div>
            <div className="flex items-center justify-between pt-2 text-sm font-semibold">
              <span>Total L + E</span>
              <span className="tnum">{formatWireINR(data.totalLiabilitiesAndEquity)}</span>
            </div>
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Chart of accounts — account catalogue from the trial-balance report
// (the endpoint lists every account, including zero-balance ones)
// ---------------------------------------------------------------------------

function ChartOfAccountsReport({ period }: { period: string }) {
  const to = monthEnd(period);
  const { data, loading, error, reload } = useReport<WireTrialBalance>(
    `/api/v1/reports/trial-balance?to=${to}`,
  );
  const accounts = (data?.accounts ?? []).sort((a, b) => a.account.code.localeCompare(b.account.code));

  return (
    <SectionCard
      title="Chart of accounts"
      description={`${accounts.length} accounts · served by the ReportService`}
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Normal side</TableHead>
              <TableHead>Control account</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow>
                <TableCell colSpan={6}>
                  <ReportSkeleton />
                </TableCell>
              </TableRow>
            )}
            {error && (
              <TableRow>
                <TableCell colSpan={6}>
                  <ReportError message={error} onRetry={reload} />
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && accounts.map((r) => (
              <TableRow key={r.account.code}>
                <TableCell className="font-mono text-xs">{r.account.code}</TableCell>
                <TableCell className="text-sm font-medium">{r.account.name}</TableCell>
                <TableCell>
                  <Pill tone={typePillTone[r.account.type] ?? "neutral"}>{r.account.type.toLowerCase()}</Pill>
                </TableCell>
                <TableCell className="text-xs">{r.account.normalSide.toLowerCase()}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{controlLabel(r.account.control)}</TableCell>
                <TableCell className="text-right text-sm tnum">
                  {paise(r.debitTotal) === 0 && paise(r.creditTotal) === 0 ? "—"
                    : paise(r.balance) >= 0
                      ? `${formatWireINR(r.balance)} Dr`
                      : `${formatINR(-paise(r.balance))} Cr`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </SectionCard>
  );
}
