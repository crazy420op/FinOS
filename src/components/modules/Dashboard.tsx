"use client";

import { useMemo } from "react";
import { useStore, accountBalance } from "@/lib/store";
import { KpiCard, SectionCard, Pill, EmptyState } from "@/components/fui";
import { formatINR, formatINRShort, formatDate, daysBetween, addDays, formatQty } from "@/lib/money";
import { invoiceOutstanding } from "@/lib/invoiceBalance";
import {
  TrendingUp,
  Wallet,
  Package,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Banknote,
  ShoppingCart,
  ReceiptText,
  FileText,
  Plus,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  BarChart,
  Bar,
  Legend,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import type { ModuleKey } from "@/lib/types";
import { capture } from "@/lib/client/capture";
import { Button } from "@/components/ui/button";
import { DailyBriefing } from "@/components/ai/DailyBriefing";
import {
  chartTooltipContentStyle,
  formatChartAxisINR,
  formatChartCurrency,
  renderMutedLegend,
  AccessibleChartTable,
} from "./chartHelpers";

const CHART_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];

export function Dashboard() {
  const state = useStore();
  const setModule = useStore((s) => s.setModule);
  const accounts = state.accounts;
  const journals = state.journals;
  const invoices = state.invoices;
  const bills = state.bills;
  const receipts = state.receipts;
  const payments = state.payments;

  const monthInvoices = invoices.filter((i) => i.status === "posted" && i.date.startsWith(state.selectedPeriod));
  const monthBills = bills.filter((b) => b.date.startsWith(state.selectedPeriod));
  const monthReceipts = receipts.filter((r) => r.date.startsWith(state.selectedPeriod));
  const monthPayments = payments.filter((p) => p.date.startsWith(state.selectedPeriod));

  const totalSales = monthInvoices.reduce((s, i) => s + i.taxable, 0);
  const totalTaxCollected = monthInvoices.reduce((s, i) => s + i.cgst + i.sgst + i.igst, 0);
  const totalPurchases = monthBills.reduce((s, b) => s + b.taxable, 0);
  const totalCogs = monthInvoices.reduce((s, i) => s + i.cogs, 0);
  const grossProfit = totalSales - totalCogs;
  const collected = monthReceipts.reduce((s, r) => s + r.amount, 0);
  const paidOut = monthPayments.reduce((s, p) => s + p.amount, 0);

  const bank = accountBalance(accounts, journals, "1100");
  const cash = accountBalance(accounts, journals, "1000");
  const receivables = accountBalance(accounts, journals, "1300");
  const payables = -accountBalance(accounts, journals, "2100");
  const inventory = accountBalance(accounts, journals, "1400");

  const trend = Array.from({ length: new Date(Date.UTC(Number(state.selectedPeriod.slice(0, 4)), Number(state.selectedPeriod.slice(5, 7)), 0)).getUTCDate() }, (_, i) => {
    // Build ISO date in UTC to avoid hydration mismatch between server (UTC)
    // and client (local timezone). new Date(2026, 9, 1+i) uses local time,
    // and toISOString() converts back to UTC — in IST (UTC+5:30) this shifts
    // the date back by one day, causing the chart to filter wrong invoices.
    const iso = `${state.selectedPeriod}-${String(i + 1).padStart(2, "0")}`;
    const day = i + 1;
    const daySales = invoices
      .filter((inv) => inv.status === "posted" && inv.date === iso)
      .reduce((s, inv) => s + inv.taxable, 0);
    const dayReceipts = receipts
      .filter((r) => r.date === iso)
      .reduce((s, r) => s + r.amount, 0);
    return {
      date: day.toString(),
      sales: (daySales / 100),
      receipts: (dayReceipts / 100),
    };
  });

  const itemSales: Record<string, number> = {};
  for (const inv of monthInvoices) {
    for (const line of inv.lines) {
      itemSales[line.itemId] = (itemSales[line.itemId] ?? 0) + line.taxable;
    }
  }
  const topItems = Object.entries(itemSales)
    .map(([id, value]) => ({
      name: state.items.find((i) => i.id === id)?.name ?? id,
      value: (value / 100),
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  const taxData = [
    { name: "Output CGST", value: (monthInvoices.reduce((s, i) => s + i.cgst, 0) / 100) },
    { name: "Output SGST", value: (monthInvoices.reduce((s, i) => s + i.sgst, 0) / 100) },
    { name: "Output IGST", value: (monthInvoices.reduce((s, i) => s + i.igst, 0) / 100) },
  ].filter((d) => d.value > 0);

  const today = new Date().toISOString().slice(0, 10);
  const periodLabel = new Date(`${state.selectedPeriod}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const periodMonth = new Date(`${state.selectedPeriod}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });
  const agingBuckets = { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  for (const inv of invoices) {
    if (inv.status !== "posted") continue;
    const due = invoiceOutstanding(inv);
    if (due <= 0) continue;
    const party = state.parties.find((p) => p.id === inv.partyId);
    const dueIso = inv.dueDate ?? addDays(inv.date, party?.creditDays ?? 30);
    const overdueDays = daysBetween(dueIso, today);
    if (overdueDays <= 0) agingBuckets.current += due;
    else if (overdueDays <= 30) agingBuckets["1-30"] += due;
    else if (overdueDays <= 60) agingBuckets["31-60"] += due;
    else if (overdueDays <= 90) agingBuckets["61-90"] += due;
    else agingBuckets["90+"] += due;
  }
  const agingData = [
    { bucket: "Current", value: (agingBuckets.current / 100), tone: CHART_COLORS[0] },
    { bucket: "1-30", value: (agingBuckets["1-30"] / 100), tone: CHART_COLORS[1] },
    { bucket: "31-60", value: (agingBuckets["31-60"] / 100), tone: "var(--chart-4)" },
    { bucket: "61-90", value: (agingBuckets["61-90"] / 100), tone: "var(--warning)" },
    { bucket: "90+", value: (agingBuckets["90+"] / 100), tone: "var(--destructive)" },
  ];

  const recentJournals = [...journals]
    .filter((j) => j.date.startsWith(state.selectedPeriod) && !j.source.startsWith("OPENING_BALANCE"))
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
    .slice(0, 6);

  const overdueInvoices = invoices.filter((inv) => {
    if (inv.status !== "posted") return false;
    const due = invoiceOutstanding(inv);
    if (due <= 0) return false;
    const party = state.parties.find((p) => p.id === inv.partyId);
    return (inv.dueDate ?? addDays(inv.date, party?.creditDays ?? 30)) < today;
  });

  // Real low-stock items, derived exactly like the inventory module:
  // running qty from the item's last stock movement vs. its reorder level.
  const lowStockItems = useMemo(() => {
    const quantities = new Map<string, number>();
    for (const movement of state.stockMovements) {
      quantities.set(movement.itemId, movement.runningQty);
    }
    return state.items
      .map((item) => {
        const qty = quantities.get(item.id) ?? 0;
        return { item, qty, low: qty <= item.reorderLevel };
      })
      .filter((row) => row.low);
  }, [state.items, state.stockMovements]);


  return (
    <div className="space-y-4">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">
            {state.business.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {state.business.fy} · {periodLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Fast capture using the same module + trigger flow as the command palette */}
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => capture("newInvoice")}>
            <Plus className="h-3.5 w-3.5" />
            New invoice
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => capture("newBill")}>
            <Plus className="h-3.5 w-3.5" />
            New bill
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => capture("newReceipt")}>
            <Plus className="h-3.5 w-3.5" />
            Record receipt
          </Button>
          {overdueInvoices.length > 0 && (
            <Pill tone="danger">
              <AlertTriangle className="h-3 w-3" />
              {overdueInvoices.length} overdue
            </Pill>
          )}
        </div>
      </div>

      <DailyBriefing />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label={`Sales (${periodMonth})`}
          value={formatINR(totalSales)}
          delta={`+${monthInvoices.length} invoices · GP ${formatINRShort(grossProfit)}`}
          deltaTone="success"
          icon={TrendingUp}
        />
        <KpiCard
          label="Collected"
          value={formatINR(collected)}
          delta={`${monthReceipts.length} verified receipts`}
          deltaTone="success"
          icon={Banknote}
        />
        <KpiCard
          label="Purchases"
          value={formatINR(totalPurchases)}
          delta={`${monthBills.length} bills posted`}
          deltaTone="neutral"
          icon={ShoppingCart}
        />
        <KpiCard
          label="Tax collected"
          value={formatINR(totalTaxCollected)}
          delta="CGST + SGST + IGST"
          deltaTone="neutral"
          icon={ReceiptText}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Bank balance" value={formatINR(bank)} icon={Wallet} hint="HDFC Current" />
        <KpiCard label="Cash in hand" value={formatINR(cash)} icon={Banknote} hint="Counter cash" />
        <KpiCard label="Inventory value" value={formatINR(inventory)} icon={Package} hint="Moving avg cost" />
        <KpiCard
          label="Receivables"
          value={formatINR(receivables)}
          delta={`${overdueInvoices.length} overdue`}
          deltaTone={overdueInvoices.length > 0 ? "danger" : "neutral"}
          icon={ArrowUpRight}
        />
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-3">
        <SectionCard
          title="Sales vs collections"
          description={`Daily for ${periodLabel} (₹) · solid sales, dashed collections`}
          className="min-w-0 lg:col-span-2"
          bodyClassName="min-w-0 p-2"
        >
          {trend.every((d) => d.sales === 0 && d.receipts === 0) ? (
            <div className="flex h-[260px] items-center justify-center">
              <EmptyState
                icon={TrendingUp}
                title="No activity this period"
                description={`No sales or collections recorded for ${periodLabel}.`}
              />
            </div>
          ) : (
            <div className="w-full min-w-0">
              <div className="h-[260px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend} margin={{ top: 12, right: 12, left: 10, bottom: 0 }}>
                  <defs>
                    <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="rctGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-2)" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="var(--chart-2)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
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
                    domain={[0, "auto"]}
                    tickFormatter={formatChartAxisINR}
                    width={64}
                    tickMargin={6}
                  />
                  <Tooltip
                    contentStyle={chartTooltipContentStyle}
                    isAnimationActive={false}
                    formatter={(val: unknown, name?: unknown) => [
                      formatChartCurrency(val),
                      String(name ?? ""),
                    ]}
                    labelFormatter={(day) => `Day ${day}, ${periodMonth}`}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={renderMutedLegend}
                  />
                  <Area
                    type="monotone"
                    dataKey="sales"
                    name="Sales"
                    stroke="var(--chart-1)"
                    fill="url(#salesGrad)"
                    strokeWidth={2}
                    dot={{ r: 2.5, fill: "var(--chart-1)" }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="receipts"
                    name="Collections"
                    stroke="var(--chart-2)"
                    strokeDasharray="4 4"
                    fill="url(#rctGrad)"
                    strokeWidth={2}
                    dot={{ r: 2.5, fill: "var(--chart-2)" }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                </AreaChart>
                </ResponsiveContainer>
              </div>
              <AccessibleChartTable
                caption={`Daily sales and collections for ${periodLabel}`}
                headers={["Day", "Sales", "Collections"]}
                rows={trend.map((d) => [
                  `Day ${d.date}`,
                  formatChartCurrency(d.sales),
                  formatChartCurrency(d.receipts),
                ])}
              />
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Tax composition"
          description="Output tax by component (₹)"
          className="min-w-0"
          bodyClassName="min-w-0"
        >
          {taxData.length === 0 ? (
            <div className="flex h-[260px] items-center justify-center">
              <EmptyState
                icon={ReceiptText}
                title="No output tax this period"
                description={`No output tax recorded in ${periodLabel}.`}
              />
            </div>
          ) : (
            <div className="w-full min-w-0">
              <div className="h-[210px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                  <Pie
                    data={taxData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={75}
                    paddingAngle={3}
                    isAnimationActive={false}
                  >
                    {taxData.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={chartTooltipContentStyle}
                    isAnimationActive={false}
                    formatter={(val: unknown, name?: unknown) => [
                      formatChartCurrency(val),
                      String(name ?? ""),
                    ]}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={renderMutedLegend}
                  />
                </PieChart>
              </ResponsiveContainer>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1 border-t border-border pt-2 text-center text-xs">
                {taxData.map((item) => (
                  <div key={item.name} className="truncate">
                    <div className="font-mono font-medium text-foreground">
                      {formatChartCurrency(item.value)}
                    </div>
                    <div className="truncate text-muted-foreground">{item.name.replace("Output ", "")}</div>
                  </div>
                ))}
              </div>
              <AccessibleChartTable
                caption={`Tax composition for ${periodLabel}`}
                headers={["Tax Component", "Amount"]}
                rows={taxData.map((d) => [d.name, formatChartCurrency(d.value)])}
              />
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-3">
        <SectionCard
          title="Receivables aging"
          description="Outstanding by bucket (₹)"
          className="min-w-0 lg:col-span-2"
          bodyClassName="min-w-0"
          right={
            <button
              onClick={() => setModule("reports")}
              className="text-xs font-medium text-primary hover:underline"
            >
              View report →
            </button>
          }
        >
          {agingData.every((d) => d.value === 0) ? (
            <div className="flex h-[220px] items-center justify-center">
              <EmptyState
                icon={FileText}
                title="No outstanding receivables"
                description="All posted sales invoices are fully settled."
              />
            </div>
          ) : (
            <div className="w-full min-w-0">
              <div className="h-[220px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={agingData} margin={{ top: 12, right: 12, left: 10, bottom: 0 }}>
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
                    formatter={(v: unknown) => [formatChartCurrency(v), "Outstanding"]}
                  />
                  <Bar dataKey="value" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                    {agingData.map((d, i) => (
                      <Cell key={i} fill={d.tone} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              </div>
              <AccessibleChartTable
                caption="Receivables aging by bucket"
                headers={["Bucket", "Outstanding Amount"]}
                rows={agingData.map((d) => [d.bucket, formatChartCurrency(d.value)])}
              />
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Top items by sales"
          description={`Taxable value, ${periodLabel}`}
          className="min-w-0"
          bodyClassName="min-w-0"
        >
          <div className="space-y-3">
            {topItems.length === 0 ? (
              <EmptyState icon={Package} title="No sales yet" />
            ) : (
              topItems.map((item, i) => {
                const max = topItems[0].value || 1;
                return (
                  <div key={item.name}>
                    <div className="mb-1 flex items-center justify-between text-sm">
                      <span className="font-medium text-foreground">
                        {i + 1}. {item.name}
                      </span>
                      <span className="tnum text-muted-foreground">
                        {formatINRShort(item.value * 100)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${(item.value / max) * 100}%`,
                          background: CHART_COLORS[i % CHART_COLORS.length],
                        }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </SectionCard>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-3">
        <SectionCard
          title="Recent activity"
          description="Latest journal entries"
          className="min-w-0 lg:col-span-2"
          right={
            <button
              onClick={() => setModule("accounting" as ModuleKey)}
              className="text-xs font-medium text-primary hover:underline"
            >
              View ledger →
            </button>
          }
          bodyClassName="min-w-0 p-0"
        >
          {recentJournals.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={FileText}
                title="No recent activity"
                description={`No journals recorded for ${periodLabel}.`}
              />
            </div>
          ) : (
            <div className="divide-y divide-border">
            {recentJournals.map((j) => {
              const dr = j.lines.reduce((s, l) => s + l.debit, 0);
              const isReceipt = j.source === "RECEIPT.record";
              const isPayment = j.source === "PAYOUT.pay-bill";
              const isSale = j.source === "INVOICE.post";
              const isPurchase = j.source === "BILL.post";
              const Icon = isReceipt
                ? ArrowDownRight
                : isPayment
                ? ArrowUpRight
                : isSale
                ? ReceiptText
                : isPurchase
                ? ShoppingCart
                : FileText;
              return (
                <div key={j.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{j.description}</p>
                    <p className="break-words text-xs text-muted-foreground">
                      {j.number} · {j.source} · {formatDate(j.date)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tnum text-sm font-semibold text-foreground">{formatINR(dr)}</p>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      {j.lines.length} lines
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </SectionCard>

        <SectionCard
          title="Action items"
          description="Things that need attention"
          className="min-w-0"
          bodyClassName="min-w-0"
        >
          <div className="space-y-3">
            {overdueInvoices.length > 0 && (
              <ActionItem
                icon={AlertTriangle}
                tone="danger"
                title={`${overdueInvoices.length} overdue invoice${overdueInvoices.length > 1 ? "s" : ""}`}
                description={
                  formatINR(overdueInvoices.reduce((s, i) => s + invoiceOutstanding(i), 0)) +
                  " past due"
                }
                onClick={() => setModule("collections")}
              />
            )}
            {lowStockItems.length > 0 && (
              <ActionItem
                icon={Package}
                tone="warning"
                title={`${lowStockItems.length} item${lowStockItems.length > 1 ? "s" : ""} at or below reorder level`}
                description={lowStockItems
                  .slice(0, 3)
                  .map((row) => `${row.item.name} (${formatQty(row.qty)} ${row.item.unit})`)
                  .join(", ")}
                onClick={() => setModule("inventory")}
              />
            )}
            <ActionItem
              icon={ReceiptText}
              tone="info"
              title="GSTR-3B preparation"
              description="Review output tax and filings in the GST module"
              onClick={() => setModule("gst")}
            />
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

function ActionItem({
  icon: Icon,
  tone,
  title,
  description,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: "danger" | "warning" | "info" | "success";
  title: string;
  description: string;
  onClick?: () => void;
}) {
  const toneCls: Record<string, string> = {
    danger: "bg-destructive/10 text-destructive",
    warning: "bg-warning/15 text-warning",
    info: "bg-info/10 text-info",
    success: "bg-success/10 text-success",
  };
  return (
    <button
      onClick={onClick}
      className="flex w-full items-start gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted/50"
    >
      <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${toneCls[tone]}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
    </button>
  );
}
