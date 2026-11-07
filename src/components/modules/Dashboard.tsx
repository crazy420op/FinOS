"use client";

import { useStore, accountBalance } from "@/lib/store";
import { KpiCard, SectionCard, StatusBadge, Pill, EmptyState } from "@/components/fui";
import { formatINR, formatINRShort, formatDate, daysBetween, addDays } from "@/lib/money";
import { invoiceOutstanding } from "@/lib/invoiceBalance";
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  Package,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  Banknote,
  ShoppingCart,
  ReceiptText,
  FileText,
  CheckCircle2,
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
      sales: Math.round(daySales / 100),
      receipts: Math.round(dayReceipts / 100),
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
      value: Math.round(value / 100),
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  const taxData = [
    { name: "Output CGST", value: Math.round(monthInvoices.reduce((s, i) => s + i.cgst, 0) / 100) },
    { name: "Output SGST", value: Math.round(monthInvoices.reduce((s, i) => s + i.sgst, 0) / 100) },
    { name: "Output IGST", value: Math.round(monthInvoices.reduce((s, i) => s + i.igst, 0) / 100) },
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
    { bucket: "Current", value: Math.round(agingBuckets.current / 100), tone: CHART_COLORS[0] },
    { bucket: "1-30", value: Math.round(agingBuckets["1-30"] / 100), tone: CHART_COLORS[1] },
    { bucket: "31-60", value: Math.round(agingBuckets["31-60"] / 100), tone: CHART_COLORS[2] },
    { bucket: "61-90", value: Math.round(agingBuckets["61-90"] / 100), tone: CHART_COLORS[3] },
    { bucket: "90+", value: Math.round(agingBuckets["90+"] / 100), tone: CHART_COLORS[4] },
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

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {state.business.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {state.business.fy} · {periodLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="success">
            <CheckCircle2 className="h-3 w-3" />
            Books reconciled through 30 Oct
          </Pill>
          <Pill tone="warning">
            <Clock className="h-3 w-3" />
            Period open
          </Pill>
        </div>
      </div>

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

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          title="Sales vs collections"
          description={`Daily for ${periodLabel} (₹)`}
          className="lg:col-span-2"
          bodyClassName="p-2"
        >
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={trend} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
              <defs>
                <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="rctGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--chart-2)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--chart-2)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 12,
                }}
              />
              <Area
                type="monotone"
                dataKey="sales"
                name="Sales"
                stroke="var(--chart-1)"
                fill="url(#salesGrad)"
                strokeWidth={2}
              />
              <Area
                type="monotone"
                dataKey="receipts"
                name="Collections"
                stroke="var(--chart-2)"
                fill="url(#rctGrad)"
                strokeWidth={2}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
            </AreaChart>
          </ResponsiveContainer>
        </SectionCard>

        <SectionCard title="Tax composition" description="Output tax by component (₹)">
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie
                data={taxData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={50}
                outerRadius={85}
                paddingAngle={2}
              >
                {taxData.map((_, i) => (
                  <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
            </PieChart>
          </ResponsiveContainer>
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          title="Receivables aging"
          description="Outstanding by bucket (₹)"
          className="lg:col-span-2"
          right={
            <button
              onClick={() => setModule("reports")}
              className="text-xs font-medium text-primary hover:underline"
            >
              View report →
            </button>
          }
        >
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={agingData} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="bucket" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  fontSize: 12,
                }}
                formatter={(v: number) => [`₹${v.toLocaleString("en-IN")}`, "Outstanding"]}
              />
              <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                {agingData.map((d, i) => (
                  <Cell key={i} fill={d.tone} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </SectionCard>

        <SectionCard title="Top items by sales" description={`Taxable value, ${periodLabel}`}>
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

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          title="Recent activity"
          description="Latest journal entries"
          className="lg:col-span-2"
          right={
            <button
              onClick={() => setModule("accounting" as ModuleKey)}
              className="text-xs font-medium text-primary hover:underline"
            >
              View ledger →
            </button>
          }
          bodyClassName="p-0"
        >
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
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{j.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {j.number} · {j.source} · {formatDate(j.date)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="tnum text-sm font-semibold text-foreground">{formatINR(dr)}</p>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      {j.lines.length} lines
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>

        <SectionCard title="Action items" description="Things that need attention">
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
            <ActionItem
              icon={Clock}
              tone="warning"
              title="Bank statement pending"
              description="HDFC statement for 28-31 Oct not yet imported"
              onClick={() => setModule("reports")}
            />
            <ActionItem
              icon={ReceiptText}
              tone="info"
              title="GSTR-3B preparation"
              description="Draft due 20 November · review output tax"
              onClick={() => setModule("gst")}
            />
            <ActionItem
              icon={Package}
              tone="warning"
              title="Low stock alert"
              description="Shampoo Sachet Box below reorder level"
              onClick={() => setModule("inventory")}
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
    warning: "bg-warning/15 text-warning-foreground",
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
