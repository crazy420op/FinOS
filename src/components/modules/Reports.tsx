"use client";

import { EvidenceCard } from "@/components/ai/EvidenceCard";
import { MonthEndReview } from "@/components/ai/MonthEndReview";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { SectionCard, Pill, EmptyState } from "@/components/fui";
import { formatINR, formatDate } from "@/lib/money";
import {
  bucketLabel,
  formatWireINR,
  monthEnd,
  monthStart,
  paise,
  periodLabel,
  usePeriodOptions,
  useReport,
  type WireCashBankBookRow,
  type WireException,
  type WirePartyAging,
  type WirePartyStatementLine,
  type WireStockRow,
  type WireGeneralLedgerRow,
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
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DataPagination, useDataPagination } from "@/components/ui/data-pagination";
import { FileText } from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  LineChart,
  Line,
  ReferenceLine,
} from "recharts";
import {
  chartTooltipContentStyle,
  formatChartAxisINR,
  formatChartCurrency,
  renderMutedLegend,
  AccessibleChartTable,
} from "./chartHelpers";

// ---------------------------------------------------------------------------
// Shared report plumbing (period selection, loading/error states)
// ---------------------------------------------------------------------------

const AGING_BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;

function ReportError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2">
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

/** Reserves the chart's real height so loading never looks like an empty plot. */
function ReportChartSkeleton({ height }: { height: number }) {
  return (
    <div
      role="status"
      aria-label="Loading chart data"
      className="flex w-full items-end gap-2 px-3 pb-8 pt-4"
      style={{ height }}
    >
      {[45, 70, 38, 88, 55, 72, 30, 62, 80, 48, 66, 36].map((barHeight, i) => (
        <Skeleton
          key={i}
          className="min-w-0 flex-1 animate-pulse rounded-sm"
          style={{ height: `${barHeight}%` }}
        />
      ))}
      <span className="sr-only">Loading chart data…</span>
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

const severityPillTone: Record<string, "info" | "warning" | "danger"> = {
  INFO: "info",
  WARNING: "warning",
  CRITICAL: "danger",
};

/** Debit-positive paise → "₹1,234.00 Dr" / "₹1,234.00 Cr", as the server reports balances. */
function signedBalance(amount: number): string {
  return `${formatINR(Math.abs(amount))} ${amount >= 0 ? "Dr" : "Cr"}`;
}

// ---------------------------------------------------------------------------
// Reports module
// ---------------------------------------------------------------------------

export function Reports() {
  const state = useStore();
  const [tab, setTab] = useState("ar-aging");
  const period = state.selectedPeriod;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Reports</h1>
          <p className="text-sm text-muted-foreground">
            All figures are served by the ReportService from posted journals. Select an accounting period to scope the reports.
          </p>
        </div>
        <PeriodPicker period={period} onChange={state.setPeriod} />
      </div>

      <EvidenceCard module="reports" />
      <MonthEndReview />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="ar-aging">AR aging</TabsTrigger>
          <TabsTrigger value="ap-aging">AP aging</TabsTrigger>
          <TabsTrigger value="gl">General ledger</TabsTrigger>
          <TabsTrigger value="cashflow">Cash flow</TabsTrigger>
          <TabsTrigger value="stock">Stock valuation</TabsTrigger>
          <TabsTrigger value="recon">Reconciliation</TabsTrigger>
          <TabsTrigger value="party-statement">Party statement</TabsTrigger>
        </TabsList>

        <TabsContent value="ar-aging"><ARAging period={period} /></TabsContent>
        <TabsContent value="ap-aging"><APAging period={period} /></TabsContent>
        <TabsContent value="gl"><GeneralLedger period={period} /></TabsContent>
        <TabsContent value="cashflow"><CashFlow /></TabsContent>
        <TabsContent value="stock"><StockReport /></TabsContent>
        <TabsContent value="recon"><Reconciliation period={period} /></TabsContent>
        <TabsContent value="party-statement"><PartyStatement /></TabsContent>
      </Tabs>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AR / AP aging — GET /api/v1/reports/ar-aging | ap-aging?to=
// ---------------------------------------------------------------------------

function AgingView({
  kind,
  tone,
  period,
  detailTone,
}: {
  kind: "ar-aging" | "ap-aging";
  tone: "success" | "destructive";
  period: string;
  detailTone: string;
}) {
  const asOf = monthEnd(period);
  const { data, loading, error, reload } = useReport<WirePartyAging[]>(
    `/api/v1/reports/${kind}?to=${asOf}`,
  );
  // Server rows arrive sorted by total outstanding (largest first).
  const parties = useMemo(() => data ?? [], [data]);

  // Bucket totals are sums of server-provided party rows (view-level only).
  const chartData = useMemo(
    () =>
      AGING_BUCKETS.map((bucket) => ({
        bucket: bucketLabel(bucket),
        amount: (parties.reduce((s, p) => s + paise(p.buckets.find((b) => b.label === bucket)?.amount), 0) / 100),
      })),
    [parties],
  );
  const total = parties.reduce((s, p) => s + paise(p.total), 0);
  const totalInBucket = (bucket: string) =>
    parties.reduce((s, p) => s + paise(p.buckets.find((b) => b.label === bucket)?.amount), 0);

  if (error) {
    return (
      <SectionCard
        title={kind === "ar-aging" ? "Receivables aging" : "Payables aging"}
        description={`As of ${formatDate(asOf)} · served by the ReportService`}
      >
        <ReportError message={error} onRetry={reload} />
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <SectionCard
          title={kind === "ar-aging" ? "Receivables aging chart" : "Payables aging chart"}
          description={`Outstanding by bucket (₹) as of ${formatDate(asOf)}`}
          className="min-w-0"
          bodyClassName="min-w-0"
        >
          {loading ? (
            <ReportChartSkeleton height={240} />
          ) : chartData.every((d) => d.amount === 0) ? (
            <div className="flex h-[240px] items-center justify-center">
              <EmptyState
                icon={FileText}
                title={`No outstanding ${kind === "ar-aging" ? "receivables" : "payables"}`}
                description={`No outstanding ${kind === "ar-aging" ? "receivables" : "payables"} recorded as of ${formatDate(asOf)}.`}
              />
            </div>
          ) : (
            <div className="w-full min-w-0">
              <div className="h-[240px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 12, right: 12, left: 10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    stroke="var(--muted-foreground)"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={4}
                  />
                  <YAxis
                    stroke="var(--muted-foreground)"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    domain={[0, "auto"]}
                    tickFormatter={formatChartAxisINR}
                    width={64}
                    tickMargin={6}
                  />
                  <Tooltip
                    contentStyle={chartTooltipContentStyle}
                    isAnimationActive={false}
                    formatter={(v: unknown) => [
                      formatChartCurrency(v),
                      kind === "ar-aging" ? "Outstanding receivables" : "Outstanding payables",
                    ]}
                  />
                  <Bar dataKey="amount" fill={kind === "ar-aging" ? "var(--chart-2)" : "var(--chart-4)"} radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
              </div>
              <AccessibleChartTable
                caption={`${kind === "ar-aging" ? "Receivables" : "Payables"} aging by bucket as of ${formatDate(asOf)}`}
                headers={["Bucket", "Outstanding Amount"]}
                rows={chartData.map((d) => [d.bucket, formatChartCurrency(d.amount)])}
              />
            </div>
          )}
        </SectionCard>
        <SectionCard
          title="Summary"
          description={loading ? "Loading outstanding balances…" : `Total outstanding by party: ${formatINR(total)}`}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bucket</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={3}>
                    <ReportSkeleton rows={AGING_BUCKETS.length} />
                  </TableCell>
                </TableRow>
              ) : (
                AGING_BUCKETS.map((bucket) => {
                  const amount = totalInBucket(bucket);
                  return (
                    <TableRow key={bucket}>
                      <TableCell className="text-sm font-medium">{bucketLabel(bucket)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(amount)}</TableCell>
                      <TableCell className="text-right text-xs tnum text-muted-foreground">
                        {((amount / (total || 1)) * 100).toFixed(1)}%
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </SectionCard>
      </div>

      <SectionCard
        title={kind === "ar-aging" ? "Receivables by party" : "Payables by party"}
        description={`Aging as of ${formatDate(asOf)} · bucketed by due date`}
        bodyClassName="p-0"
      >
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Party</TableHead>
                {AGING_BUCKETS.map((bucket) => (
                  <TableHead key={bucket} className="text-right">{bucketLabel(bucket)}</TableHead>
                ))}
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow>
                  <TableCell colSpan={AGING_BUCKETS.length + 2}>
                    <ReportSkeleton />
                  </TableCell>
                </TableRow>
              )}
              {error && (
                <TableRow>
                  <TableCell colSpan={AGING_BUCKETS.length + 2}>
                    <ReportError message={error} onRetry={reload} />
                  </TableCell>
                </TableRow>
              )}
              {!loading && !error && !parties.length && (
                <TableRow>
                  <TableCell colSpan={AGING_BUCKETS.length + 2}>
                    <p className="py-6 text-center text-sm text-muted-foreground">Nothing outstanding in this period.</p>
                  </TableCell>
                </TableRow>
              )}
              {!loading && !error && parties.map((p) => (
                <TableRow key={p.partyId}>
                  <TableCell className="text-sm font-medium">{p.partyName}</TableCell>
                  {AGING_BUCKETS.map((bucket) => {
                    const amount = paise(p.buckets.find((b) => b.label === bucket)?.amount);
                    return (
                      <TableCell key={bucket} className={`text-right text-sm tnum ${amount > 0 ? detailTone : "text-muted-foreground"}`}>
                        {amount !== 0 ? formatINR(amount) : "—"}
                      </TableCell>
                    );
                  })}
                  <TableCell className="text-right text-sm tnum font-medium">{formatWireINR(p.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            {!loading && !error && parties.length > 0 && (
              <tfoot>
                <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                  <TableCell className="text-sm">Total</TableCell>
                  {AGING_BUCKETS.map((bucket) => (
                    <TableCell key={bucket} className="text-right text-sm tnum">{formatINR(totalInBucket(bucket))}</TableCell>
                  ))}
                  <TableCell className="text-right text-sm tnum">{formatINR(total)}</TableCell>
                </TableRow>
              </tfoot>
            )}
          </Table>
        </div>
      </SectionCard>
      <p className="text-[10px] text-muted-foreground">
        Newest-money buckets first. {tone === "success" ? "Receivable" : "Payable"} balances are authoritative from the server report.
      </p>
    </div>
  );
}

function ARAging({ period }: { period: string }) {
  return <AgingView kind="ar-aging" tone="success" detailTone="text-warning" period={period} />;
}

function APAging({ period }: { period: string }) {
  return <AgingView kind="ap-aging" tone="destructive" detailTone="" period={period} />;
}

// ---------------------------------------------------------------------------
// General ledger — GET /api/v1/reports/general-ledger?account=&from=&to=
// ---------------------------------------------------------------------------

function GeneralLedger({ period }: { period: string }) {
  const state = useStore();
  const from = monthStart(period);
  const to = monthEnd(period);
  const accounts = useMemo(
    () => state.accounts.slice().sort((a, b) => a.code.localeCompare(b.code)),
    [state.accounts],
  );
  const [accountCode, setAccountCode] = useState("");
  const selected = accountCode || accounts[0]?.code || null;
  const { data, loading, error, reload } = useReport<WireGeneralLedgerRow[]>(
    selected
      ? `/api/v1/reports/general-ledger?account=${encodeURIComponent(selected)}&from=${from}&to=${to}`
      : null,
  );
  const rows = (data ?? []).slice().sort((a, b) => a.date.localeCompare(b.date));
  // Server-side running balances and totals cover the full row set; pagination
  // only limits the rows rendered on screen.
  const totalDebit = rows.reduce((s, r) => s + paise(r.debit), 0);
  const totalCredit = rows.reduce((s, r) => s + paise(r.credit), 0);
  const closing = rows.length ? paise(rows[rows.length - 1].balance) : 0;
  const pagination = useDataPagination(rows, `${selected ?? ""}-${from}-${to}`);
  const visibleRows = pagination.visible;
  const currentPage = pagination.page;

  if (!accounts.length) {
    return (
      <SectionCard title="General ledger" description="Served by the ReportService">
        <EmptyState icon={FileText} title="No accounts" description="Load a workspace snapshot to pick a ledger account." />
      </SectionCard>
    );
  }

  return (
    <SectionCard
      title="General ledger"
      description={`${periodLabel(period)} · running balances are server-provided`}
      right={
        <select
          value={selected ?? ""}
          onChange={(e) => setAccountCode(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          aria-label="Ledger account"
        >
          {accounts.map((a) => (
            <option key={a.code} value={a.code}>
              {a.code} · {a.name}
            </option>
          ))}
        </select>
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Journal</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow>
                <TableCell colSpan={7}>
                  <ReportSkeleton />
                </TableCell>
              </TableRow>
            )}
            {error && (
              <TableRow>
                <TableCell colSpan={7}>
                  <ReportError message={error} onRetry={reload} />
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && !rows.length && (
              <TableRow>
                <TableCell colSpan={7}>
                  <p className="py-6 text-center text-sm text-muted-foreground">No postings on this account in {periodLabel(period)}.</p>
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && visibleRows.map((r, i) => (
              <TableRow key={`${r.journalId}-${currentPage * pagination.pageSize + i}`}>
                <TableCell className="text-sm">{formatDate(r.date)}</TableCell>
                <TableCell className="font-mono text-xs">{r.journalId.slice(0, 12)}</TableCell>
                <TableCell>
                  <Pill tone="neutral">{r.sourceKind.toLowerCase().replace(/_/g, " ")}</Pill>
                </TableCell>
                <TableCell className="text-sm">{r.description}</TableCell>
                <TableCell className="text-right text-sm tnum">{paise(r.debit) > 0 ? formatWireINR(r.debit) : "—"}</TableCell>
                <TableCell className="text-right text-sm tnum">{paise(r.credit) > 0 ? formatWireINR(r.credit) : "—"}</TableCell>
                <TableCell className={`text-right text-sm tnum font-medium ${paise(r.balance) >= 0 ? "" : "text-destructive"}`}>
                  {formatWireINR(r.balance)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {!loading && !error && rows.length > 0 && (
            <tfoot>
              <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                <TableCell colSpan={4} className="text-right text-sm">Totals</TableCell>
                <TableCell className="text-right text-sm tnum">{formatINR(totalDebit)}</TableCell>
                <TableCell className="text-right text-sm tnum">{formatINR(totalCredit)}</TableCell>
                <TableCell className="text-right text-sm tnum">Closing {formatINR(closing)}</TableCell>
              </TableRow>
            </tfoot>
          )}
        </Table>
      </div>
      {!loading && !error && rows.length > 0 && (
        <DataPagination
          page={currentPage}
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
// Cash & bank book — GET /api/v1/reports/cash-bank-book?from=&to=
// ---------------------------------------------------------------------------

function CashStat({
  label,
  value,
  tone,
  loading,
}: {
  label: string;
  value: number;
  tone?: "success" | "destructive";
  loading: boolean;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      {loading ? (
        <Skeleton className="mt-2 h-7 w-24" />
      ) : (
        <p
          className={`mt-1 text-xl font-semibold tnum ${
            tone === "success" ? "text-success" : tone === "destructive" ? "text-destructive" : ""
          }`}
        >
          {formatINR(value)}
        </p>
      )}
    </div>
  );
}

function CashFlow() {
  const state = useStore();
  const period = state.selectedPeriod;
  const from = monthStart(period);
  const to = monthEnd(period);
  const { data, loading, error, reload } = useReport<WireCashBankBookRow[]>(
    `/api/v1/reports/cash-bank-book?from=${from}&to=${to}`,
  );
  const rows = useMemo(() => data ?? [], [data]);
  // Stats and chart aggregate the full server row set; pagination only limits
  // the rows rendered in the book table.
  const pagination = useDataPagination(rows, period);
  const visibleRows = pagination.visible;

  // Cards and chart only aggregate the server rows that are displayed; every
  // running balance is shown exactly as the report returns it (per account).
  const totals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    for (const row of rows) {
      inflow += paise(row.debit);
      outflow += paise(row.credit);
    }
    return { inflow, outflow, net: inflow - outflow };
  }, [rows]);

  const chartData = useMemo(() => {
    const days = new Map<string, { date: string; inflow: number; outflow: number }>();
    for (const row of rows) {
      const day = days.get(row.date) ?? { date: row.date, inflow: 0, outflow: 0 };
      day.inflow += paise(row.debit);
      day.outflow += paise(row.credit);
      days.set(row.date, day);
    }
    return [...days.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((day) => ({
        date: day.date.slice(8),
        inflow: (day.inflow / 100),
        outflow: (day.outflow / 100),
        net: ((day.inflow - day.outflow) / 100),
      }));
  }, [rows]);

  if (error) {
    return (
      <SectionCard
        title={`Cash & bank book (${periodLabel(period)})`}
        description={`${formatDate(from)} – ${formatDate(to)} · served by the ReportService`}
      >
        <ReportError message={error} onRetry={reload} />
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <CashStat label="Inflow" value={totals.inflow} tone="success" loading={loading} />
        <CashStat label="Outflow" value={totals.outflow} tone="destructive" loading={loading} />
        <CashStat label="Net" value={totals.net} tone={totals.net >= 0 ? "success" : "destructive"} loading={loading} />
      </div>
      <SectionCard
        title={`Cash flow (${periodLabel(period)})`}
        description="Daily cash + bank movements from posted journals (₹) · solid inflow, dashed outflow, dotted net"
        className="min-w-0"
        bodyClassName="min-w-0"
      >
        {loading ? (
          <ReportChartSkeleton height={280} />
        ) : chartData.length === 0 || chartData.every((d) => d.inflow === 0 && d.outflow === 0 && d.net === 0) ? (
          <div className="flex h-[240px] items-center justify-center">
            <EmptyState
              icon={FileText}
              title="No cash or bank movements"
              description={`No cash or bank transactions recorded for ${periodLabel(period)}.`}
            />
          </div>
        ) : (
          <div className="w-full min-w-0">
            <div className="h-[280px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 12, right: 12, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="date"
                  stroke="var(--muted-foreground)"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={8}
                  tickMargin={4}
                />
                <YAxis
                  stroke="var(--muted-foreground)"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  domain={[
                    (dataMin: number) => Math.min(0, dataMin),
                    (dataMax: number) => Math.max(0, dataMax),
                  ]}
                  tickFormatter={formatChartAxisINR}
                  width={64}
                  tickMargin={6}
                />
                <ReferenceLine y={0} stroke="var(--border)" strokeWidth={1.5} strokeDasharray="2 2" />
                <Tooltip
                  contentStyle={chartTooltipContentStyle}
                  isAnimationActive={false}
                  formatter={(v: unknown, name?: unknown) => [
                    formatChartCurrency(v, { sign: String(name) === "Net" }),
                    String(name ?? ""),
                  ]}
                  labelFormatter={(day) => `Day ${day}, ${periodLabel(period)}`}
                />
                <Legend
                  wrapperStyle={{ fontSize: 12 }}
                  formatter={renderMutedLegend}
                />
                <Line
                  type="monotone"
                  dataKey="inflow"
                  name="Inflow"
                  stroke="var(--chart-1)"
                  strokeWidth={2}
                  dot={{ r: 3, fill: "var(--chart-1)" }}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="outflow"
                  name="Outflow"
                  stroke="var(--chart-4)"
                  strokeWidth={2}
                  strokeDasharray="6 3"
                  dot={{ r: 3, fill: "var(--chart-4)" }}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="net"
                  name="Net"
                  stroke="var(--chart-2)"
                  strokeWidth={2.5}
                  strokeDasharray="2 3"
                  dot={{ r: 3.5, fill: "var(--chart-2)" }}
                  activeDot={{ r: 6 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
            </div>
            <AccessibleChartTable
              caption={`Daily cash movements for ${periodLabel(period)}`}
              headers={["Day", "Inflow", "Outflow", "Net"]}
              rows={chartData.map((d) => [
                `Day ${d.date}`,
                formatChartCurrency(d.inflow),
                formatChartCurrency(d.outflow),
                formatChartCurrency(d.net, { sign: true }),
              ])}
            />
          </div>
        )}
      </SectionCard>
      <SectionCard
        title="Cash & bank book"
        description={`${formatDate(from)} – ${formatDate(to)} · running balances per account come from the server`}
        bodyClassName="p-0"
      >
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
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
              {!loading && !rows.length && (
                <TableRow>
                  <TableCell colSpan={6}>
                    <p className="py-6 text-center text-sm text-muted-foreground">No cash or bank postings in this period.</p>
                  </TableCell>
                </TableRow>
              )}
              {!loading && visibleRows.map((row, i) => (
                <TableRow key={`${row.accountCode}-${row.date}-${pagination.page * pagination.pageSize + i}`}>
                  <TableCell className="text-sm">{formatDate(row.date)}</TableCell>
                  <TableCell className="text-sm font-medium">
                    {row.accountName}
                    <span className="ml-1 font-mono text-xs text-muted-foreground">{row.accountCode}</span>
                  </TableCell>
                  <TableCell className="text-sm">{row.description}</TableCell>
                  <TableCell className="text-right text-sm tnum">{paise(row.debit) > 0 ? formatWireINR(row.debit) : "—"}</TableCell>
                  <TableCell className="text-right text-sm tnum">{paise(row.credit) > 0 ? formatWireINR(row.credit) : "—"}</TableCell>
                  <TableCell className={`text-right text-sm tnum font-medium ${paise(row.balance) >= 0 ? "" : "text-destructive"}`}>
                    {formatWireINR(row.balance)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stock valuation — GET /api/v1/reports/stock
// ---------------------------------------------------------------------------

function StockReport() {
  const { data, loading, error, reload } = useReport<WireStockRow[]>("/api/v1/reports/stock");
  const rows = data ?? [];

  return (
    <SectionCard
      title="Stock valuation report"
      description="Moving weighted-average cost · served by the ReportService"
      right={
        error ? <ReportError message={error} onRetry={reload} /> : loading ? <Skeleton className="h-5 w-24" /> : null
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Item ID</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Avg cost</TableHead>
              <TableHead className="text-right">Value</TableHead>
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
            {!loading && !error && !rows.length && (
              <TableRow>
                <TableCell colSpan={6}>
                  <p className="py-6 text-center text-sm text-muted-foreground">No stock on hand for this workspace.</p>
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && rows.map((r, i) => (
              <TableRow key={`${r.itemId}-${r.locationId}-${i}`}>
                <TableCell className="text-sm font-medium">{r.itemName ?? r.itemId}</TableCell>
                <TableCell className="font-mono text-xs">{r.locationId}</TableCell>
                <TableCell className="font-mono text-xs">{r.itemId}</TableCell>
                <TableCell className="text-right text-sm tnum">{Number.parseFloat(r.quantity) || 0}</TableCell>
                <TableCell className="text-right text-xs tnum text-muted-foreground">{formatWireINR(r.averageCost)}</TableCell>
                <TableCell className="text-right text-sm tnum font-medium">{formatWireINR(r.value)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          {!loading && !error && rows.length > 0 && (
            <tfoot>
              <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                <TableCell colSpan={5} className="text-right text-sm">Total stock value</TableCell>
                <TableCell className="text-right text-sm tnum">
                  {formatINR(rows.reduce((s, r) => s + paise(r.value), 0))}
                </TableCell>
              </TableRow>
            </tfoot>
          )}
        </Table>
      </div>
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Reconciliation — GET /api/v1/reports/exceptions?to=
// ---------------------------------------------------------------------------

function Reconciliation({ period }: { period: string }) {
  const asOf = monthEnd(period);
  const { data, loading, error, reload } = useReport<WireException[]>(
    `/api/v1/reports/exceptions?to=${asOf}`,
  );
  const rows = data ?? [];

  return (
    <SectionCard
      title="Reconciliation exceptions"
      description={`Visible control exceptions as of ${formatDate(asOf)} · served by the ReportService`}
      right={
        !loading && !error ? (
          <Pill tone={rows.length === 0 ? "success" : "warning"}>
            {rows.length === 0 ? "No exceptions" : `${rows.length} open`}
          </Pill>
        ) : null
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Severity</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Message</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow>
                <TableCell colSpan={5}>
                  <ReportSkeleton />
                </TableCell>
              </TableRow>
            )}
            {error && (
              <TableRow>
                <TableCell colSpan={5}>
                  <ReportError message={error} onRetry={reload} />
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && !rows.length && (
              <TableRow>
                <TableCell colSpan={5}>
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No reconciliation exceptions for the selected period.
                  </p>
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && rows.map((r, i) => (
              <TableRow key={`${r.kind}-${r.referenceId ?? i}`}>
                <TableCell>
                  <Pill tone={severityPillTone[r.severity] ?? "neutral"}>{r.severity.toLowerCase()}</Pill>
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {r.kind.toLowerCase().replace(/_/g, " ")}
                </TableCell>
                <TableCell className="text-sm">{r.message}</TableCell>
                <TableCell className="text-sm">{r.date ? formatDate(r.date) : "—"}</TableCell>
                <TableCell className="text-right text-sm tnum">{r.amount ? formatWireINR(r.amount) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Party statement — GET /api/v1/reports/party-statement?partyId=&to=
// ---------------------------------------------------------------------------

function PartyStatement() {
  const state = useStore();
  const [selectedParty, setSelectedParty] = useState("");
  const to = monthEnd(state.selectedPeriod);
  const partyId = selectedParty || state.parties[0]?.id || "";
  const party = state.parties.find((p) => p.id === partyId);
  const { data, loading, error, reload } = useReport<WirePartyStatementLine[]>(
    partyId ? `/api/v1/reports/party-statement?partyId=${encodeURIComponent(partyId)}&to=${to}` : null,
  );

  const rows = data ?? [];
  // Opening journals (source kind OPENING_BALANCE, surfaced as "OPENING") are
  // returned first; the balance on the last of them is the opening position.
  let openingCount = 0;
  while (openingCount < rows.length && rows[openingCount].kind === "OPENING") openingCount += 1;
  const openingBalance = openingCount > 0 ? paise(rows[openingCount - 1].balance) : 0;
  const transactions = rows.slice(openingCount);
  const totalDr = transactions.reduce((sum, row) => sum + paise(row.debit), 0);
  const totalCr = transactions.reduce((sum, row) => sum + paise(row.credit), 0);
  const closing = rows.length ? paise(rows[rows.length - 1].balance) : 0;
  // Pagination affects the displayed transaction lines only; the opening row
  // and the closing-balance footer stay computed over the full statement.
  const pagination = useDataPagination(transactions, `${partyId}-${to}`);
  const visibleTransactions = pagination.visible;

  if (!partyId) {
    return <EmptyState icon={FileText} title="No parties" description="Load a workspace snapshot to view a party statement." />;
  }

  return (
    <SectionCard
      title="Party ledger statement"
      description={`${party?.name ?? partyId} · as of ${formatDate(to)} · served by the ReportService`}
      right={
        <select
          value={partyId}
          onChange={(e) => setSelectedParty(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          aria-label="Party"
        >
          {state.parties.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && <TableRow><TableCell colSpan={6}><ReportSkeleton rows={4} /></TableCell></TableRow>}
            {error && <TableRow><TableCell colSpan={6}><ReportError message={error} onRetry={reload} /></TableCell></TableRow>}
            {!loading && !error && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6}>
                  <p className="py-6 text-center text-sm text-muted-foreground">No statement lines for this period.</p>
                </TableCell>
              </TableRow>
            )}
            {!loading && !error && rows.length > 0 && (
              <TableRow className="bg-muted/20">
                <TableCell className="text-sm text-muted-foreground">—</TableCell>
                <TableCell className="text-sm font-medium">Opening balance</TableCell>
                <TableCell className="text-xs text-muted-foreground">Balance brought forward</TableCell>
                <TableCell className="text-right text-sm tnum">—</TableCell>
                <TableCell className="text-right text-sm tnum">—</TableCell>
                <TableCell className="text-right text-sm tnum font-medium">{signedBalance(openingBalance)}</TableCell>
              </TableRow>
            )}
            {!loading && !error && visibleTransactions.map((r, i) => (
              <TableRow key={`${r.date}-${r.accountCode}-${pagination.page * pagination.pageSize + i}`}>
                <TableCell className="text-sm">{formatDate(r.date)}</TableCell>
                <TableCell><Pill tone="neutral">{r.kind.toLowerCase().replace(/_/g, " ")}</Pill></TableCell>
                <TableCell className="text-sm">{r.description}</TableCell>
                <TableCell className="text-right text-sm tnum">{paise(r.debit) > 0 ? formatWireINR(r.debit) : "—"}</TableCell>
                <TableCell className="text-right text-sm tnum">{paise(r.credit) > 0 ? formatWireINR(r.credit) : "—"}</TableCell>
                <TableCell className="text-right text-sm tnum font-medium">{signedBalance(paise(r.balance))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          {!loading && !error && rows.length > 0 && (
            <tfoot>
              <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                <TableCell colSpan={3} className="text-right text-sm">Closing balance</TableCell>
                <TableCell className="text-right text-sm tnum">{formatINR(totalDr)}</TableCell>
                <TableCell className="text-right text-sm tnum">{formatINR(totalCr)}</TableCell>
                <TableCell className="text-right text-sm tnum">{signedBalance(closing)}</TableCell>
              </TableRow>
            </tfoot>
          )}
        </Table>
      </div>
      {!loading && !error && pagination.total > 0 && (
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
