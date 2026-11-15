"use client";

import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { buildPartyBalanceIndex, type PartyBalanceIndex } from "@/lib/partyBalances";
import { invoiceOutstanding } from "@/lib/invoiceBalance";
import { SectionCard, StatusBadge, EmptyState, Pill } from "@/components/fui";
import { formatINR, formatDate, daysBetween, addDays } from "@/lib/money";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Plus, Search, Users, Phone, Mail, MapPin } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export function Parties() {
  const state = useStore();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [view, setView] = useState<string | null>(null);
  const [tab, setTab] = useState("all");
  const aiCustomerFilter =
    state.copilotFilter?.kind === "parties" && state.copilotFilter.partyType === "customer";
  const activeTab = aiCustomerFilter ? "customers" : tab;

  const balances = useMemo(
    () =>
      buildPartyBalanceIndex({
        parties: state.parties,
        invoices: state.invoices,
        bills: state.bills,
        receipts: state.receipts,
      }),
    [state.parties, state.invoices, state.bills, state.receipts],
  );

  // Selecting a tab by hand replaces the assistant filter instead of leaving
  // a hidden party-type filter active behind the visible tab.
  function handleTabChange(value: string) {
    setTab(value);
    if (state.copilotFilter?.kind === "parties") state.setCopilotFilter(undefined);
  }

  const customers = state.parties.filter((p) => p.type === "customer" || p.type === "both");
  const suppliers = state.parties.filter((p) => p.type === "supplier" || p.type === "both");

  const totalReceivable = balances.totalReceivable;
  const totalPayable = balances.totalPayable;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Parties</h1>
          <p className="text-sm text-muted-foreground">
            Customers and suppliers. A party can be both. Approved beneficiary versions are immutable.
          </p>
        </div>
        <Button onClick={() => toast({ title: "Add party coming soon" })}>
          <Plus className="h-4 w-4" />
          Add party
        </Button>
      </div>

      {aiCustomerFilter && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-info/20 bg-info/5 px-3 py-2 text-sm">
          <span>Showing customers from the assistant.</span>
          <Button
            variant="link"
            className="h-auto px-0 text-xs"
            onClick={() => state.setCopilotFilter(undefined)}
          >
            Clear AI filter
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Total receivables
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-warning">{formatINR(totalReceivable)}</p>
            <p className="text-xs text-muted-foreground">{customers.length} customers</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Total payables
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">{formatINR(totalPayable)}</p>
            <p className="text-xs text-muted-foreground">{suppliers.length} suppliers</p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList>
          <TabsTrigger value="all">All ({state.parties.length})</TabsTrigger>
          <TabsTrigger value="customers">Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="suppliers">Suppliers ({suppliers.length})</TabsTrigger>
        </TabsList>

        {["all", "customers", "suppliers"].map((tab) => (
          <TabsContent key={tab} value={tab}>
            <SectionCard
              title="Parties"
              right={
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label="Search parties"
                    placeholder="Search name, GSTIN, city…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-9 w-56 pl-8 text-sm"
                  />
                </div>
              }
              bodyClassName="p-0"
            >
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>GSTIN</TableHead>
                      <TableHead>City</TableHead>
                      <TableHead className="text-right">Credit days</TableHead>
                      <TableHead className="text-right">Receivable</TableHead>
                      <TableHead className="text-right">Payable</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {state.parties
                      .filter((p) => {
                        if (tab === "customers" && !(p.type === "customer" || p.type === "both")) return false;
                        if (tab === "suppliers" && !(p.type === "supplier" || p.type === "both")) return false;
                        if (!search) return true;
                        const s = search.toLowerCase();
                        return (
                          p.name.toLowerCase().includes(s) ||
                          (p.gstin ?? "").toLowerCase().includes(s) ||
                          p.city.toLowerCase().includes(s)
                        );
                      })
                      .map((p) => {
                        const balance = balances.byPartyId.get(p.id);
                        const rec = Math.max(0, balance?.receivable ?? 0);
                        const pay = Math.max(0, balance?.payable ?? 0);
                        return (
                          <TableRow
                            key={p.id}
                            className="cursor-pointer hover:bg-muted/50"
                            onClick={() => setView(p.id)}
                          >
                            <TableCell className="text-sm font-medium">{p.name}</TableCell>
                            <TableCell>
                              <Pill tone={p.type === "customer" ? "info" : p.type === "supplier" ? "warning" : "success"}>
                                {p.type}
                              </Pill>
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{p.gstin ?? "—"}</TableCell>
                            <TableCell className="text-sm">{p.city}, {p.state}</TableCell>
                            <TableCell className="text-right text-sm tnum">{p.creditDays}d</TableCell>
                            <TableCell className="text-right text-sm tnum">
                              {rec > 0 ? <span className="text-warning font-medium">{formatINR(rec)}</span> : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="text-right text-sm tnum">
                              {pay > 0 ? <span className="text-destructive font-medium">{formatINR(pay)}</span> : <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="text-muted-foreground">→</TableCell>
                          </TableRow>
                        );
                      })}
                  </TableBody>
                </Table>
              </div>
            </SectionCard>
          </TabsContent>
        ))}
      </Tabs>

      {view && <PartyDetailDrawer partyId={view} balances={balances} onClose={() => setView(null)} />}
    </div>
  );
}

function PartyDetailDrawer({
  partyId,
  balances,
  onClose,
}: {
  partyId: string;
  balances: PartyBalanceIndex;
  onClose: () => void;
}) {
  const state = useStore();
  const party = state.parties.find((p) => p.id === partyId);
  if (!party) return null;
  const balance = balances.byPartyId.get(party.id);
  const rec = Math.max(0, balance?.receivable ?? 0);
  const pay = Math.max(0, balance?.payable ?? 0);
  const invoices = state.invoices.filter((i) => i.partyId === party.id);
  const bills = state.bills.filter((b) => b.partyId === party.id);
  const receipts = state.receipts.filter((r) => r.partyId === party.id);
  const payments = state.payments.filter((p) => p.partyId === party.id);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-background/80 backdrop-blur-sm">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg overflow-y-auto scroll-slim border-l border-border bg-card shadow-xl">
        <div className="sticky top-0 border-b border-border bg-card px-5 py-4">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-lg font-semibold">{party.name}</h2>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <Pill tone={party.type === "customer" ? "info" : party.type === "supplier" ? "warning" : "success"}>
                  {party.type}
                </Pill>
                <Pill tone="neutral">{party.creditDays}d credit</Pill>
              </div>
            </div>
            <button onClick={onClose} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted">✕</button>
          </div>
        </div>

        <div className="space-y-5 p-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-border p-3">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Receivable</p>
              <p className="mt-0.5 text-lg font-semibold tnum text-warning">{formatINR(rec)}</p>
            </div>
            <div className="rounded-lg border border-border p-3">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Payable</p>
              <p className="mt-0.5 text-lg font-semibold tnum text-destructive">{formatINR(pay)}</p>
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Contact</p>
            {party.gstin && (
              <div className="flex items-center gap-2 text-sm">
                <MapPin className="h-4 w-4 text-muted-foreground" />
                <span className="font-mono text-xs">GSTIN {party.gstin}</span>
              </div>
            )}
            <div className="flex items-center gap-2 text-sm">
              <MapPin className="h-4 w-4 text-muted-foreground" />
              <span>{party.city}, {party.state} · {party.placeOfSupply}</span>
            </div>
            {party.phone && (
              <div className="flex items-center gap-2 text-sm">
                <Phone className="h-4 w-4 text-muted-foreground" />
                <span>{party.phone}</span>
              </div>
            )}
            {party.email && (
              <div className="flex items-center gap-2 text-sm">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span>{party.email}</span>
              </div>
            )}
            <p className="text-xs text-muted-foreground">On books since {formatDate(party.createdAt)}</p>
          </div>

          {invoices.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Invoices ({invoices.length})
              </p>
              <div className="space-y-1">
                {invoices.slice(0, 8).map((inv) => {
                  const balance = invoiceOutstanding(inv);
                  const dueIso = inv.dueDate ?? addDays(inv.date, party.creditDays);
                  const overdueDays = daysBetween(dueIso, new Date().toISOString().slice(0, 10));
                  return (
                    <div key={inv.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                      <div>
                        <p className="font-mono text-xs font-medium">{inv.number}</p>
                        <p className="text-xs text-muted-foreground">{formatDate(inv.date)}</p>
                      </div>
                      <div className="text-right">
                        <p className="tnum font-medium">{formatINR(inv.total)}</p>
                        <p className={`text-xs tnum ${balance > 0 ? (overdueDays > 0 ? "text-destructive" : "text-warning") : "text-success"}`}>
                          {balance > 0 ? `${formatINR(balance)} due` : "settled"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {bills.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Bills ({bills.length})
              </p>
              <div className="space-y-1">
                {bills.map((b) => {
                  const balance = Math.max(0, b.total - b.allocated - (b.returned ?? 0));
                  return (
                    <div key={b.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                      <div>
                        <p className="font-mono text-xs font-medium">{b.number}</p>
                        <p className="text-xs text-muted-foreground">{formatDate(b.date)}</p>
                      </div>
                      <div className="text-right">
                        <p className="tnum font-medium">{formatINR(b.total)}</p>
                        <p className={`text-xs tnum ${balance > 0 ? "text-destructive" : "text-success"}`}>
                          {balance > 0 ? `${formatINR(balance)} due` : "settled"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {receipts.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Receipts ({receipts.length})
              </p>
              <div className="space-y-1">
                {receipts.map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                    <div>
                      <p className="font-mono text-xs font-medium">{r.number}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(r.date)} · {r.method.toUpperCase()}</p>
                    </div>
                    <div className="text-right">
                      <p className="tnum font-medium text-success">{formatINR(r.amount)}</p>
                      <StatusBadge status={r.status} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {payments.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Payments ({payments.length})
              </p>
              <div className="space-y-1">
                {payments.map((p) => (
                  <div key={p.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                    <div>
                      <p className="font-mono text-xs font-medium">{p.number}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(p.date)} · {p.method.toUpperCase()}</p>
                    </div>
                    <div className="text-right">
                      <p className="tnum font-medium text-destructive">{formatINR(p.amount)}</p>
                      <StatusBadge status={p.status} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {invoices.length === 0 && bills.length === 0 && (
            <EmptyState icon={Users} title="No transactions yet" description="This party has no invoices or bills in this period." />
          )}
        </div>
      </div>
    </div>
  );
}
