"use client";

import { useState } from "react";
import { useStore, accountBalance, partyReceivable, partyPayable } from "@/lib/store";
import { SectionCard, Pill, EmptyState } from "@/components/fui";
import { formatINR, formatDate, daysBetween, addDays } from "@/lib/money";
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
import { Download, BarChart3, AlertTriangle, FileText, Banknote } from "lucide-react";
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
} from "recharts";

const TODAY = "2026-10-31";

export function Reports() {
  const [tab, setTab] = useState("ar-aging");
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Reports</h1>
          <p className="text-sm text-muted-foreground">
            All totals derive from posted journals and drill down to source documents. Background summaries carry a processed-through marker.
          </p>
        </div>
        <Button variant="outline" size="sm">
          <Download className="h-3.5 w-3.5" />
          Export all
        </Button>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="ar-aging">AR aging</TabsTrigger>
          <TabsTrigger value="ap-aging">AP aging</TabsTrigger>
          <TabsTrigger value="cashflow">Cash flow</TabsTrigger>
          <TabsTrigger value="stock">Stock valuation</TabsTrigger>
          <TabsTrigger value="recon">Reconciliation</TabsTrigger>
          <TabsTrigger value="party-statement">Party statement</TabsTrigger>
        </TabsList>

        <TabsContent value="ar-aging"><ARAging /></TabsContent>
        <TabsContent value="ap-aging"><APAging /></TabsContent>
        <TabsContent value="cashflow"><CashFlow /></TabsContent>
        <TabsContent value="stock"><StockReport /></TabsContent>
        <TabsContent value="recon"><Reconciliation /></TabsContent>
        <TabsContent value="party-statement"><PartyStatement /></TabsContent>
      </Tabs>
    </div>
  );
}

function ARAging() {
  const state = useStore();
  const buckets: Record<string, { count: number; amount: number; rows: typeof state.invoices }> = {
    Current: { count: 0, amount: 0, rows: [] },
    "1-30": { count: 0, amount: 0, rows: [] },
    "31-60": { count: 0, amount: 0, rows: [] },
    "61-90": { count: 0, amount: 0, rows: [] },
    "90+": { count: 0, amount: 0, rows: [] },
  };
  for (const inv of state.invoices) {
    const balance = inv.total - inv.allocated;
    if (balance <= 0) continue;
    const party = state.parties.find((p) => p.id === inv.partyId);
    const dueDate = addDays(inv.date, party?.creditDays ?? 30);
    const overdue = daysBetween(dueDate, TODAY);
    let bucket: keyof typeof buckets;
    if (overdue <= 0) bucket = "Current";
    else if (overdue <= 30) bucket = "1-30";
    else if (overdue <= 60) bucket = "31-60";
    else if (overdue <= 90) bucket = "61-90";
    else bucket = "90+";
    buckets[bucket].count += 1;
    buckets[bucket].amount += balance;
    buckets[bucket].rows.push(inv);
  }
  const chartData = Object.entries(buckets).map(([k, v]) => ({ bucket: k, amount: Math.round(v.amount / 100) }));
  const total = Object.values(buckets).reduce((s, v) => s + v.amount, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Receivables aging chart" description="Outstanding by bucket (₹)">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={chartData} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="bucket" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
              <Tooltip
                contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                formatter={(v: number) => [`₹${v.toLocaleString("en-IN")}`, "Outstanding"]}
              />
              <Bar dataKey="amount" fill="var(--chart-2)" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </SectionCard>
        <SectionCard title="Summary" description={`Total outstanding: ${formatINR(total)}`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bucket</TableHead>
                <TableHead className="text-right">Invoices</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {Object.entries(buckets).map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell className="text-sm font-medium">{k}</TableCell>
                  <TableCell className="text-right text-sm tnum">{v.count}</TableCell>
                  <TableCell className="text-right text-sm tnum">{formatINR(v.amount)}</TableCell>
                  <TableCell className="text-right text-xs tnum text-muted-foreground">
                    {((v.amount / (total || 1)) * 100).toFixed(1)}%
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      </div>

      <SectionCard title="Open receivables detail" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Invoice</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Due date</TableHead>
                <TableHead>Party</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Allocated</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead>Bucket</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {state.invoices
                .filter((i) => i.total - i.allocated > 0)
                .sort((a, b) => a.date.localeCompare(b.date))
                .map((inv) => {
                  const balance = inv.total - inv.allocated;
                  const party = state.parties.find((p) => p.id === inv.partyId);
                  const dueDate = addDays(inv.date, party?.creditDays ?? 30);
                  const overdue = daysBetween(dueDate, TODAY);
                  const bucket = overdue <= 0 ? "Current" : overdue <= 30 ? "1-30" : overdue <= 60 ? "31-60" : overdue <= 90 ? "61-90" : "90+";
                  return (
                    <TableRow key={inv.id}>
                      <TableCell className="font-mono text-xs">{inv.number}</TableCell>
                      <TableCell className="text-sm">{formatDate(inv.date)}</TableCell>
                      <TableCell className="text-sm">{formatDate(dueDate)}</TableCell>
                      <TableCell className="text-sm">{party?.name}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inv.total)}</TableCell>
                      <TableCell className="text-right text-sm tnum text-success">{formatINR(inv.allocated)}</TableCell>
                      <TableCell className="text-right text-sm tnum font-medium text-warning-foreground">{formatINR(balance)}</TableCell>
                      <TableCell>
                        <Pill tone={overdue <= 0 ? "success" : overdue <= 30 ? "warning" : "danger"}>
                          {bucket}
                          {overdue > 0 && ` · ${overdue}d`}
                        </Pill>
                      </TableCell>
                    </TableRow>
                  );
                })}
            </TableBody>
          </Table>
        </div>
      </SectionCard>
    </div>
  );
}

function APAging() {
  const state = useStore();
  return (
    <SectionCard title="Payables aging" description="Outstanding supplier bills" bodyClassName="p-0">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bill</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Due date</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Allocated</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {state.bills
              .filter((b) => b.total - b.allocated > 0)
              .sort((a, b) => a.date.localeCompare(b.date))
              .map((b) => {
                const balance = b.total - b.allocated;
                const party = state.parties.find((p) => p.id === b.partyId);
                const dueDate = addDays(b.date, party?.creditDays ?? 30);
                const overdue = daysBetween(dueDate, TODAY);
                return (
                  <TableRow key={b.id}>
                    <TableCell className="font-mono text-xs">{b.number}</TableCell>
                    <TableCell className="text-sm">{formatDate(b.date)}</TableCell>
                    <TableCell className="text-sm">{formatDate(dueDate)}</TableCell>
                    <TableCell className="text-sm">{party?.name}</TableCell>
                    <TableCell className="text-right text-sm tnum">{formatINR(b.total)}</TableCell>
                    <TableCell className="text-right text-sm tnum text-success">{formatINR(b.allocated)}</TableCell>
                    <TableCell className="text-right text-sm tnum font-medium text-destructive">{formatINR(balance)}</TableCell>
                  </TableRow>
                );
              })}
          </TableBody>
        </Table>
      </div>
    </SectionCard>
  );
}

function CashFlow() {
  const state = useStore();
  // Build daily cash flow from journals (excluding opening)
  const days: Record<string, { date: string; inflow: number; outflow: number }> = {};
  for (const j of state.journals) {
    if (j.source === "migration.opening") continue;
    if (!j.date.startsWith("2026-10")) continue;
    if (!days[j.date]) days[j.date] = { date: j.date, inflow: 0, outflow: 0 };
    for (const l of j.lines) {
      // cash/bank credits = outflow; debits = inflow
      if (l.accountCode === "1000" || l.accountCode === "1100") {
        if (l.debit > 0) days[j.date].inflow += l.debit;
        if (l.credit > 0) days[j.date].outflow += l.credit;
      }
    }
  }
  const data = Object.values(days)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date.slice(8),
      inflow: Math.round(d.inflow / 100),
      outflow: Math.round(d.outflow / 100),
      net: Math.round((d.inflow - d.outflow) / 100),
    }));

  const totalIn = data.reduce((s, d) => s + d.inflow, 0);
  const totalOut = data.reduce((s, d) => s + d.outflow, 0);
  const net = totalIn - totalOut;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Inflow</p>
          <p className="mt-1 text-xl font-semibold tnum text-success">₹{totalIn.toLocaleString("en-IN")}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Outflow</p>
          <p className="mt-1 text-xl font-semibold tnum text-destructive">₹{totalOut.toLocaleString("en-IN")}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Net</p>
          <p className={`mt-1 text-xl font-semibold tnum ${net >= 0 ? "text-success" : "text-destructive"}`}>₹{net.toLocaleString("en-IN")}</p>
        </div>
      </div>
      <SectionCard title="Cash flow (October 2026)" description="Bank + cash movements from posted journals (₹)">
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={data} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
            <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
            <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
            <Tooltip
              contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
              formatter={(v: number, name: string) => [`₹${v.toLocaleString("en-IN")}`, name]}
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line type="monotone" dataKey="inflow" name="Inflow" stroke="var(--chart-1)" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="outflow" name="Outflow" stroke="var(--chart-4)" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="net" name="Net" stroke="var(--chart-2)" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </SectionCard>
    </div>
  );
}

function StockReport() {
  const state = useStore();
  const items = state.items.map((item) => {
    const movements = state.stockMovements.filter((m) => m.itemId === item.id);
    const last = movements[movements.length - 1];
    const qty = last?.runningQty ?? 0;
    const value = last?.runningValue ?? 0;
    return { ...item, qty, value, avgCost: qty > 0 ? Math.round(value / qty) : 0 };
  });

  return (
    <SectionCard title="Stock valuation report" description="As of 31 October 2026 · moving weighted-average cost" bodyClassName="p-0">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>SKU</TableHead>
              <TableHead>Item</TableHead>
              <TableHead>HSN</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Avg cost</TableHead>
              <TableHead className="text-right">Value</TableHead>
              <TableHead className="text-right">Sale price</TableHead>
              <TableHead className="text-right">Sale value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="font-mono text-xs">{i.sku}</TableCell>
                <TableCell className="text-sm font-medium">{i.name}</TableCell>
                <TableCell className="font-mono text-xs">{i.hsn}</TableCell>
                <TableCell className="text-right text-sm tnum">{i.qty.toFixed(2)} {i.unit}</TableCell>
                <TableCell className="text-right text-xs tnum text-muted-foreground">{formatINR(i.avgCost)}</TableCell>
                <TableCell className="text-right text-sm tnum font-medium">{formatINR(i.value)}</TableCell>
                <TableCell className="text-right text-xs tnum text-muted-foreground">{formatINR(i.salePrice)}</TableCell>
                <TableCell className="text-right text-sm tnum">{formatINR(i.qty * i.salePrice)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <tfoot>
            <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
              <TableCell colSpan={5} className="text-right text-sm">Total stock value</TableCell>
              <TableCell className="text-right text-sm tnum">{formatINR(items.reduce((s, i) => s + i.value, 0))}</TableCell>
              <TableCell />
              <TableCell className="text-right text-sm tnum">{formatINR(items.reduce((s, i) => s + i.qty * i.salePrice, 0))}</TableCell>
            </TableRow>
          </tfoot>
        </Table>
      </div>
    </SectionCard>
  );
}

function Reconciliation() {
  const state = useStore();
  const receivablesBalance = accountBalance(state.accounts, state.journals, "1300");
  const receivablesDetail = state.parties.reduce((s, p) => s + Math.max(0, partyReceivable(p.id, state)), 0);
  const payablesBalance = -accountBalance(state.accounts, state.journals, "2100");
  const payablesDetail = state.parties.reduce((s, p) => s + Math.max(0, partyPayable(p.id, state)), 0);
  const inventoryBalance = accountBalance(state.accounts, state.journals, "1400");
  // Inventory detail: sum of final stock value per item, using the latest movement by date.
  const inventoryDetail = state.items.reduce((s, i) => {
    const movements = state.stockMovements
      .filter((m) => m.itemId === i.id)
      .sort((a, b) => b.date.localeCompare(a.date));
    const latest = movements[0];
    return s + (latest?.runningValue ?? 0);
  }, 0);

  return (
    <SectionCard
      title="Control account reconciliation"
      description="Per build plan §5 rule 6: control accounts must reconcile to subledger detail"
    >
      <div className="space-y-4">
        <ReconItem
          name="Trade Receivables (1300)"
          control={receivablesBalance}
          detail={receivablesDetail}
        />
        <ReconItem
          name="Trade Payables (2100)"
          control={payablesBalance}
          detail={payablesDetail}
        />
        <ReconItem
          name="Inventory (1400)"
          control={inventoryBalance}
          detail={inventoryDetail}
        />
      </div>
    </SectionCard>
  );
}

function ReconItem({ name, control, detail }: { name: string; control: number; detail: number }) {
  const diff = control - detail;
  const ok = Math.abs(diff) < 1;
  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{name}</p>
        {ok ? (
          <Pill tone="success">Reconciled</Pill>
        ) : (
          <Pill tone="danger">Difference {formatINR(Math.abs(diff))}</Pill>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-4 text-sm">
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Control account</p>
          <p className="tnum font-semibold">{formatINR(control)}</p>
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Subledger detail</p>
          <p className="tnum font-semibold">{formatINR(detail)}</p>
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Difference</p>
          <p className={`tnum font-semibold ${ok ? "text-muted-foreground" : "text-destructive"}`}>
            {ok ? "—" : formatINR(Math.abs(diff))}
          </p>
        </div>
      </div>
    </div>
  );
}

function PartyStatement() {
  const state = useStore();
  const [selectedParty, setSelectedParty] = useState(state.parties[0]?.id ?? "");

  const party = state.parties.find((p) => p.id === selectedParty);
  if (!party) return <EmptyState icon={FileText} title="No parties" />;
  const opening = party.type === "supplier" ? party.openingPayable : party.openingReceivable;
  const invoices = state.invoices.filter((i) => i.partyId === selectedParty);
  const bills = state.bills.filter((b) => b.partyId === selectedParty);
  const receipts = state.receipts.filter((r) => r.partyId === selectedParty);
  const payments = state.payments.filter((p) => p.partyId === selectedParty);

  type Row = { date: string; ref: string; type: string; debit: number; credit: number };
  const rows: Row[] = [];
  if (party.type === "customer" || party.type === "both") {
    if (opening > 0) rows.push({ date: "2026-10-01", ref: "Opening", type: "Opening balance", debit: opening, credit: 0 });
    invoices.forEach((i) => rows.push({ date: i.date, ref: i.number, type: "Invoice", debit: i.total, credit: 0 }));
    receipts.forEach((r) => rows.push({ date: r.date, ref: r.number, type: "Receipt", debit: 0, credit: r.amount }));
  }
  if (party.type === "supplier" || party.type === "both") {
    if (opening > 0) rows.push({ date: "2026-10-01", ref: "Opening", type: "Opening balance", debit: 0, credit: opening });
    bills.forEach((b) => rows.push({ date: b.date, ref: b.number, type: "Bill", debit: 0, credit: b.total }));
    payments.forEach((p) => rows.push({ date: p.date, ref: p.number, type: "Payment", debit: p.amount, credit: 0 }));
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const totalDr = rows.reduce((s, r) => s + r.debit, 0);
  const totalCr = rows.reduce((s, r) => s + r.credit, 0);
  const closing = totalDr - totalCr;

  return (
    <SectionCard
      title="Party ledger statement"
      description="Open item detail linked to the control account"
      right={
        <select
          value={selectedParty}
          onChange={(e) => setSelectedParty(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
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
              <TableHead>Ref</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Debit</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(() => {
              let running = 0;
              return rows.map((r, i) => {
                running += r.debit - r.credit;
                return (
                  <TableRow key={i}>
                    <TableCell className="text-sm">{formatDate(r.date)}</TableCell>
                    <TableCell className="font-mono text-xs">{r.ref}</TableCell>
                    <TableCell className="text-sm">{r.type}</TableCell>
                    <TableCell className="text-right text-sm tnum">{r.debit > 0 ? formatINR(r.debit) : "—"}</TableCell>
                    <TableCell className="text-right text-sm tnum">{r.credit > 0 ? formatINR(r.credit) : "—"}</TableCell>
                    <TableCell className="text-right text-sm tnum font-medium">{formatINR(running)}</TableCell>
                  </TableRow>
                );
              });
            })()}
          </TableBody>
          <tfoot>
            <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
              <TableCell colSpan={3} className="text-right text-sm">Closing balance</TableCell>
              <TableCell className="text-right text-sm tnum">{formatINR(totalDr)}</TableCell>
              <TableCell className="text-right text-sm tnum">{formatINR(totalCr)}</TableCell>
              <TableCell className={`text-right text-sm tnum ${closing >= 0 ? "text-warning-foreground" : "text-destructive"}`}>
                {formatINR(Math.abs(closing))} {closing >= 0 ? "Dr" : "Cr"}
              </TableCell>
            </TableRow>
          </tfoot>
        </Table>
      </div>
    </SectionCard>
  );
}
