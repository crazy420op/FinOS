"use client";

import { EvidenceCard } from "@/components/ai/EvidenceCard";
import { PartyContextStrip } from "@/components/ai/PartyContextStrip";
import { useState, useCallback } from "react";
import { useStore, partyPayable } from "@/lib/store";
import type { Bill } from "@/lib/types";
import { postCommand } from "@/lib/commandClient";
import { useTriggerDialog } from "@/hooks/useTriggerDialog";
import { SectionCard, StatusBadge, EmptyState, Pill } from "@/components/fui";
import { formatINR, formatDate, formatQty, todayISO, splitTax, parsePaise } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Plus, Search, FileText, Trash2, ShoppingCart, MapPin, Landmark } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface DraftLine {
  key: string; // stable React key — rows are reordered by add/remove
  itemId: string;
  qty: string;
  rate: string;
}

export function Purchases() {
  const state = useStore();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [showCreate, setShowCreate] = useState(false);
  const [showAdjustment, setShowAdjustment] = useState(false);
  const [viewBill, setViewBill] = useState<string | null>(null);
  const [tab, setTab] = useState("bills");

  // Open the create dialog when the command palette / keyboard chord asks.
  useTriggerDialog("newBill", useCallback(() => setShowCreate(true), []));

  const bills = state.bills
    .filter((b) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "unpaid") return b.allocated === 0 && (b.returned ?? 0) === 0;
      if (statusFilter === "partial")
        return (b.allocated > 0 || (b.returned ?? 0) > 0) && b.total - b.allocated - (b.returned ?? 0) > 0;
      if (statusFilter === "paid") return b.allocated + (b.returned ?? 0) >= b.total;
      return true;
    })
    .filter((b) => {
      if (!search) return true;
      const s = search.toLowerCase();
      return (
        b.number.toLowerCase().includes(s) ||
        b.partySnapshot.name.toLowerCase().includes(s)
      );
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

  const suppliers = state.parties.filter((p) => p.type === "supplier" || p.type === "both");

  const billNet = (b: (typeof state.bills)[number]) => b.total - b.allocated - (b.returned ?? 0);
  const totalOutstanding = state.bills.reduce((s, b) => s + Math.max(0, billNet(b)), 0);
  const totalBilled = state.bills.reduce((s, b) => s + b.total, 0);
  const totalPaid = state.bills.reduce((s, b) => s + b.allocated, 0);

  return (
    <div className="space-y-4">
      <EvidenceCard module="purchases" />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Purchases</h1>
          <p className="text-sm text-muted-foreground">
            Post supplier bills with stock receipt. Duplicate detection by supplier / reference / period.
          </p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4" />
          New bill
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Total billed
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum">{formatINR(totalBilled)}</p>
            <p className="text-xs text-muted-foreground">{state.bills.length} bills</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Paid
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-success">{formatINR(totalPaid)}</p>
            <p className="text-xs text-muted-foreground">
              {((totalPaid / (totalBilled || 1)) * 100).toFixed(0)}% of billed
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Payables
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">{formatINR(totalOutstanding)}</p>
            <p className="text-xs text-muted-foreground">across suppliers</p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="bills">Bills</TabsTrigger>
          <TabsTrigger value="suppliers">Suppliers ({suppliers.length})</TabsTrigger>
          <TabsTrigger value="adjustments">
            Adjustments ({state.supplierAdjustments.length + state.purchaseReturns.length})
          </TabsTrigger>
        </TabsList>
        <TabsContent value="bills" className="space-y-4">
          <SectionCard
            title="Supplier bills"
            description={`${bills.length} bill${bills.length !== 1 ? "s" : ""}`}
            right={
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    placeholder="Search bill no / supplier…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-9 w-56 pl-8 text-sm"
                  />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="h-9 w-[140px] text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All status</SelectItem>
                    <SelectItem value="unpaid">Unpaid</SelectItem>
                    <SelectItem value="partial">Partial</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            }
            bodyClassName="p-0"
          >
            {bills.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={ShoppingCart}
                  title="No bills found"
                  description="Try adjusting the filters or record a new supplier bill."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[120px]">Number</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">Input tax</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bills.map((b) => {
                      const returned = b.returned ?? 0;
                      const balance = b.total - b.allocated - returned;
                      const state2 =
                        balance <= 0 ? "paid" : b.allocated > 0 || returned > 0 ? "partial" : "unpaid";
                      return (
                        <TableRow
                          key={b.id}
                          className="cursor-pointer hover:bg-muted/50"
                          onClick={() => setViewBill(b.id)}
                        >
                          <TableCell className="font-mono text-xs font-medium">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setViewBill(b.id);
                              }}
                              aria-label={`Open bill ${b.number}`}
                              className="rounded-xs text-left font-mono text-xs font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {b.number}
                            </button>
                          </TableCell>
                          <TableCell className="text-sm">{formatDate(b.date)}</TableCell>
                          <TableCell className="text-sm font-medium">{b.partySnapshot.name}</TableCell>
                          <TableCell className="text-right text-sm tnum">{formatINR(b.taxable)}</TableCell>
                          <TableCell className="text-right text-xs tnum text-muted-foreground">
                            {formatINR(b.cgst + b.sgst + b.igst)}
                          </TableCell>
                          <TableCell className="text-right text-sm font-semibold tnum">{formatINR(b.total)}</TableCell>
                          <TableCell className="text-right text-sm tnum">
                            {balance > 0 ? (
                              <span className="text-destructive font-medium">{formatINR(balance)}</span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={state2} />
                          </TableCell>
                          <TableCell className="text-muted-foreground" aria-hidden="true">→</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
        </TabsContent>
        <TabsContent value="suppliers">
          <SectionCard title="Suppliers" bodyClassName="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>GSTIN</TableHead>
                    <TableHead>City</TableHead>
                    <TableHead className="text-right">Bills</TableHead>
                    <TableHead className="text-right">Billed</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {suppliers.map((s) => {
                    const supplierBills = state.bills.filter((b) => b.partyId === s.id);
                    const billed = supplierBills.reduce((sum, b) => sum + b.total, 0);
                    const outstanding = partyPayable(s.id, state);
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="text-sm font-medium">{s.name}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{s.gstin ?? "—"}</TableCell>
                        <TableCell className="text-sm">{s.city}</TableCell>
                        <TableCell className="text-right text-sm tnum">{supplierBills.length}</TableCell>
                        <TableCell className="text-right text-sm tnum">{formatINR(billed)}</TableCell>
                        <TableCell className="text-right text-sm tnum">
                          {outstanding > 0 ? (
                            <span className="text-destructive font-medium">{formatINR(outstanding)}</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </SectionCard>
        </TabsContent>
        <TabsContent value="adjustments" className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={() => setShowAdjustment(true)}>
              <Plus className="h-4 w-4" />
              New adjustment
            </Button>
          </div>
          <SectionCard title="Purchase returns" description="Goods returned to suppliers; balances reduce the bill payable." bodyClassName="p-0">
            {state.purchaseReturns.length === 0 ? (
              <div className="p-4">
                <EmptyState icon={ShoppingCart} title="No purchase returns" description="Open a bill and use Full purchase return to record one." />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[120px]">Number</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead>Bill</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">Tax</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {state.purchaseReturns.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs font-medium">{r.number}</TableCell>
                        <TableCell className="text-sm">{formatDate(r.date)}</TableCell>
                        <TableCell className="text-sm font-medium">
                          {state.parties.find((p) => p.id === r.partyId)?.name ?? r.partyId.slice(0, 8)}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {state.bills.find((b) => b.id === r.billId)?.number ?? "—"}
                        </TableCell>
                        <TableCell className="text-right text-sm tnum">{formatINR(r.taxable)}</TableCell>
                        <TableCell className="text-right text-xs tnum text-muted-foreground">{formatINR(r.tax)}</TableCell>
                        <TableCell className="text-right text-sm font-semibold tnum">{formatINR(r.total)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{r.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
          <SectionCard title="Supplier debit / credit notes" description="Non-return adjustments: price corrections and tax revisions." bodyClassName="p-0">
            {state.supplierAdjustments.length === 0 ? (
              <div className="p-4">
                <EmptyState icon={FileText} title="No adjustments yet" description="Record a debit or credit note for a supplier correction." />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[120px]">Number</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">Input tax</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {state.supplierAdjustments.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="font-mono text-xs font-medium">{a.number}</TableCell>
                        <TableCell className="text-sm">{formatDate(a.date)}</TableCell>
                        <TableCell>
                          <Pill tone={a.kind === "CREDIT_NOTE" ? "success" : "warning"}>
                            {a.kind === "CREDIT_NOTE" ? "Credit note" : "Debit note"}
                          </Pill>
                        </TableCell>
                        <TableCell className="text-sm font-medium">
                          {state.parties.find((p) => p.id === a.partyId)?.name ?? a.partyId.slice(0, 8)}
                        </TableCell>
                        <TableCell className="text-right text-sm font-semibold tnum">{formatINR(a.amount)}</TableCell>
                        <TableCell className="text-right text-xs tnum text-muted-foreground">
                          {a.inputTaxAdjustment ? formatINR(a.inputTaxAdjustment) : "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{a.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>

      {showCreate && <CreateBillDialog onClose={() => setShowCreate(false)} />}
      {showAdjustment && <NewAdjustmentDialog onClose={() => setShowAdjustment(false)} />}
      {viewBill && <ViewBillDialog billId={viewBill} onClose={() => setViewBill(null)} />}
    </div>
  );
}

function CreateBillDialog({ onClose }: { onClose: () => void }) {
  const state = useStore();
  const { toast } = useToast();
  const suppliers = state.parties.filter((p) => p.type === "supplier" || p.type === "both");

  const [partyId, setPartyId] = useState<string>(suppliers[0]?.id ?? "");
  const [date, setDate] = useState(todayISO());
  // Guard against empty items array (fresh install / wiped DB).
  const firstItem = state.items[0];
  const [lines, setLines] = useState<DraftLine[]>(
    firstItem
      ? [{ key: crypto.randomUUID(), itemId: firstItem.id, qty: "10", rate: String(firstItem.purchasePrice / 100) }]
      : [],
  );

  const party = state.parties.find((p) => p.id === partyId);
  const interState =
    party && party.placeOfSupply.slice(0, 2) !== state.business.placeOfSupply.slice(0, 2);

  function addLine() {
    if (!firstItem) return;
    setLines([...lines, { key: crypto.randomUUID(), itemId: firstItem.id, qty: "1", rate: String(firstItem.purchasePrice / 100) }]);
  }
  function removeLine(idx: number) {
    setLines(lines.filter((_, i) => i !== idx));
  }
  function updateLine(idx: number, field: keyof DraftLine, value: string) {
    setLines(lines.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));
  }

  const computed = lines.map((l) => {
    const item = state.items.find((i) => i.id === l.itemId);
    const qty = parseFloat(l.qty) || 0;
    const rate = parsePaise(l.rate);
    const taxable = item ? qty * rate : 0;
    const tax = item ? splitTax(taxable, item.taxRate, !!interState) : { cgst: 0, sgst: 0, igst: 0, total: 0 };
    return { ...l, item, taxable, tax, total: taxable + tax.total };
  });
  const taxable = computed.reduce((s, l) => s + l.taxable, 0);
  const cgst = computed.reduce((s, l) => s + l.tax.cgst, 0);
  const sgst = computed.reduce((s, l) => s + l.tax.sgst, 0);
  const igst = computed.reduce((s, l) => s + l.tax.igst, 0);
  const grandTotal = taxable + cgst + sgst + igst;

  async function handlePost() {
    if (!partyId) {
      toast({ title: "Select a supplier", variant: "destructive" });
      return;
    }
    const cleanLines = lines
      .map((l) => ({
        itemId: l.itemId,
        qty: parseFloat(l.qty) || 0,
        rate: parsePaise(l.rate),
      }))
      .filter((l) => l.qty > 0 && l.rate > 0);
    if (cleanLines.length === 0) {
      toast({ title: "Lines must have qty and rate", variant: "destructive" });
      return;
    }
    try {
      const result = await postCommand<{ bill: { number: string; partySnapshot: { name: string }; total: number } }>("/api/v1/bills", {
        supplierPartyId: partyId, billDate: date, supplyType: interState ? "INTERSTATE" : "INTRASTATE",
        lines: cleanLines.map((line) => {
          const item = state.items.find((entry) => entry.id === line.itemId)!;
          return { id: crypto.randomUUID(), itemId: item.id, description: item.name, hsn: item.hsn,
            quantity: String(line.qty), unitPrice: (line.rate / 100).toFixed(2), discountRate: "0" };
        }),
      });
      toast({ title: `Bill ${result.bill.number} posted`, description: `${result.bill.partySnapshot.name} · ${formatINR(result.bill.total)}` });
      onClose();
    } catch (error) { toast({ title: error instanceof Error ? error.message : "Bill failed", variant: "destructive" }); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto scroll-slim">
        <DialogHeader>
          <DialogTitle>New supplier bill</DialogTitle>
          <DialogDescription>
            Posting records the bill and the goods receipt together: Dr Inventory + Input Tax,
            Cr Trade Payables. Stock is added at the bill rate.
          </DialogDescription>
        </DialogHeader>

        <PartyContextStrip party={party} mode="payable" className="mb-4" />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Supplier</Label>
            <Select value={partyId} onValueChange={setPartyId}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {suppliers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Bill date</Label>
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Place of supply</Label>
            <div className="flex h-9 items-center gap-1.5 rounded-md border border-input bg-muted/40 px-3 text-sm text-muted-foreground">
              <MapPin className="h-3.5 w-3.5" />
              {party?.placeOfSupply ?? "—"}
              {interState && <Pill tone="info" className="ml-auto">IGST</Pill>}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="w-24">Qty</TableHead>
                <TableHead className="w-32">Rate (₹)</TableHead>
                <TableHead className="text-right w-32">Taxable</TableHead>
                <TableHead className="text-right w-32">Tax</TableHead>
                <TableHead className="text-right w-32">Total</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {computed.map((l, i) => (
                <TableRow key={l.key}>
                  <TableCell>
                    <Select value={l.itemId} onValueChange={(v) => updateLine(i, "itemId", v)}>
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {state.items.map((it) => (
                          <SelectItem key={it.id} value={it.id}>
                            {it.name} ({it.sku})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      step="any"
                      value={l.qty}
                      onChange={(e) => updateLine(i, "qty", e.target.value)}
                      className="h-9 tnum"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      step="0.01"
                      value={l.rate}
                      onChange={(e) => updateLine(i, "rate", e.target.value)}
                      className="h-9 tnum"
                    />
                  </TableCell>
                  <TableCell className="text-right text-sm tnum">{formatINR(l.taxable)}</TableCell>
                  <TableCell className="text-right text-xs tnum text-muted-foreground">
                    {l.item?.taxRate ?? 0}% · {formatINR(l.tax.total)}
                  </TableCell>
                  <TableCell className="text-right text-sm font-semibold tnum">{formatINR(l.total)}</TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => removeLine(i)}
                      disabled={lines.length === 1}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t border-border p-2">
            <Button variant="ghost" size="sm" onClick={addLine}>
              <Plus className="h-3.5 w-3.5" />
              Add line
            </Button>
          </div>
        </div>

        <div className="flex justify-end">
          <dl className="w-64 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Taxable value</dt>
              <dd className="tnum font-medium">{formatINR(taxable)}</dd>
            </div>
            {cgst > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Input CGST</dt>
                <dd className="tnum">{formatINR(cgst)}</dd>
              </div>
            )}
            {sgst > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Input SGST</dt>
                <dd className="tnum">{formatINR(sgst)}</dd>
              </div>
            )}
            {igst > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Input IGST</dt>
                <dd className="tnum">{formatINR(igst)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-1.5 text-base font-semibold">
              <dt>Grand total</dt>
              <dd className="tnum">{formatINR(grandTotal)}</dd>
            </div>
          </dl>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handlePost}>
            <Landmark className="h-4 w-4" />
            Post bill
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ViewBillDialog({
  billId,
  onClose,
}: {
  billId: string;
  onClose: () => void;
}) {
  const state = useStore();
  const { toast } = useToast();
  const bill = state.bills.find((b) => b.id === billId);
  if (!bill) return null;
  const returned = bill.returned ?? 0;
  const balance = bill.total - bill.allocated - returned;
  const relatedPayments = state.payments.filter((p) => p.billIds.includes(bill.id));
  const relatedJournal = state.journals.find((j) => j.refId === bill.id && j.source === "BILL.post");

  const handleReturn = async () => {
    const reason = window.prompt("Reason for the purchase return");
    if (!reason?.trim()) return;
    if (bill.lines.some((line) => !line.id)) { toast({ title: "Bill line IDs are missing", variant: "destructive" }); return; }
    try {
      await postCommand(`/api/v1/bills/${bill.id}/returns`, { businessDate: todayISO(), reason: reason.trim(), lines: bill.lines.map((line) => ({ billLineId: line.id, quantity: String(line.qty) })) });
      toast({ title: "Purchase return posted" }); onClose();
    } catch (error) { toast({ title: error instanceof Error ? error.message : "Purchase return failed", variant: "destructive" }); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto scroll-slim">
        <DialogHeader>
          <div className="flex items-start justify-between">
            <div>
              <DialogTitle className="font-mono">{bill.number}</DialogTitle>
              <DialogDescription>
                Posted {formatDate(bill.date)} · {bill.partySnapshot.name}
              </DialogDescription>
            </div>
            <StatusBadge status={balance <= 0 ? "paid" : bill.allocated > 0 || returned > 0 ? "partial" : "unpaid"} />
          </div>
        </DialogHeader>

        <Tabs defaultValue="bill">
          <TabsList>
            <TabsTrigger value="bill">Bill</TabsTrigger>
            <TabsTrigger value="ledger">Ledger entry</TabsTrigger>
            <TabsTrigger value="payments">Payments ({relatedPayments.length})</TabsTrigger>
          </TabsList>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void handleReturn()}>Full purchase return</Button>
          <TabsContent value="bill" className="space-y-4">
            <div className="grid grid-cols-2 gap-4 rounded-lg border border-border p-4">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Buyer</p>
                <p className="text-sm font-semibold">{state.business.legalName}</p>
                <p className="text-xs text-muted-foreground">GSTIN {state.business.gstin}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Supplier</p>
                <p className="text-sm font-semibold">{bill.partySnapshot.name}</p>
                <p className="text-xs text-muted-foreground">GSTIN {bill.partySnapshot.gstin ?? "—"}</p>
              </div>
            </div>

            <div className="rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>HSN</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Rate</TableHead>
                    <TableHead className="text-right">Taxable</TableHead>
                    <TableHead className="text-right">Tax</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bill.lines.map((l, i) => (
                    <TableRow key={i}>
                      <TableCell className="text-sm font-medium">{l.description}</TableCell>
                      <TableCell className="font-mono text-xs">{l.hsn}</TableCell>
                      <TableCell className="text-right text-sm tnum">
                        {formatQty(l.qty)} {state.items.find((it) => it.id === l.itemId)?.unit}
                      </TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(l.rate)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(l.taxable)}</TableCell>
                      <TableCell className="text-right text-xs tnum text-muted-foreground">
                        {l.taxRate}% · {formatINR(l.cgst + l.sgst + l.igst)}
                      </TableCell>
                      <TableCell className="text-right text-sm font-semibold tnum">{formatINR(l.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="flex justify-end">
              <dl className="w-64 space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Taxable value</dt>
                  <dd className="tnum">{formatINR(bill.taxable)}</dd>
                </div>
                {bill.cgst > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Input CGST</dt>
                    <dd className="tnum">{formatINR(bill.cgst)}</dd>
                  </div>
                )}
                {bill.sgst > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Input SGST</dt>
                    <dd className="tnum">{formatINR(bill.sgst)}</dd>
                  </div>
                )}
                {bill.igst > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Input IGST</dt>
                    <dd className="tnum">{formatINR(bill.igst)}</dd>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-1.5 text-base font-semibold">
                  <dt>Total</dt>
                  <dd className="tnum">{formatINR(bill.total)}</dd>
                </div>
                <div className="flex justify-between pt-1">
                  <dt className="text-muted-foreground">Allocated</dt>
                  <dd className="tnum text-success">{formatINR(bill.allocated)}</dd>
                </div>
                {returned > 0 && (
                  <div className="flex justify-between pt-1">
                    <dt className="text-muted-foreground">Returned</dt>
                    <dd className="tnum text-success">{formatINR(returned)}</dd>
                  </div>
                )}
                <div className="flex justify-between font-medium">
                  <dt>Balance due</dt>
                  <dd className={balance > 0 ? "tnum text-destructive" : "tnum text-success"}>
                    {formatINR(Math.max(0, balance))}
                  </dd>
                </div>
              </dl>
            </div>
          </TabsContent>

          <TabsContent value="ledger" className="space-y-3">
            {relatedJournal && (
              <div className="rounded-lg border border-border">
                <div className="border-b border-border px-3 py-2">
                  <p className="text-sm font-medium">{relatedJournal.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {relatedJournal.number} · {relatedJournal.source} · {formatDate(relatedJournal.date)}
                  </p>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Account</TableHead>
                      <TableHead className="text-right">Debit</TableHead>
                      <TableHead className="text-right">Credit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {relatedJournal.lines.map((l, i) => {
                      const acc = state.accounts.find((a) => a.code === l.accountCode);
                      return (
                        <TableRow key={i}>
                          <TableCell className="text-sm">
                            <span className="font-mono text-xs text-muted-foreground">{l.accountCode}</span>{" "}
                            {acc?.name ?? "—"}
                          </TableCell>
                          <TableCell className="text-right text-sm tnum">
                            {l.debit > 0 ? formatINR(l.debit) : "—"}
                          </TableCell>
                          <TableCell className="text-right text-sm tnum">
                            {l.credit > 0 ? formatINR(l.credit) : "—"}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          <TabsContent value="payments" className="space-y-2">
            {relatedPayments.length === 0 ? (
              <EmptyState icon={FileText} title="No payments yet" description="Record a supplier payment in the Collections module." />
            ) : (
              relatedPayments.map((p) => (
                <div key={p.id} className="rounded-lg border border-border p-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-mono text-sm font-medium">{p.number}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(p.date)} · {p.method.toUpperCase()}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="tnum text-sm font-semibold">{formatINR(p.amount)}</p>
                      <StatusBadge status={p.status} />
                    </div>
                  </div>
                </div>
              ))
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function NewAdjustmentDialog({ onClose }: { onClose: () => void }) {
  const state = useStore();
  const { toast } = useToast();
  const suppliers = state.parties.filter((p) => p.type === "supplier" || p.type === "both");

  const [partyId, setPartyId] = useState<string>(suppliers[0]?.id ?? "");
  const [kind, setKind] = useState<"DEBIT_NOTE" | "CREDIT_NOTE">("DEBIT_NOTE");
  const [amount, setAmount] = useState(""); // rupees
  const [inputTax, setInputTax] = useState(""); // rupees; optional
  const [reason, setReason] = useState("");
  const [goodsReturn, setGoodsReturn] = useState(false);
  const [date, setDate] = useState(todayISO());
  const [busy, setBusy] = useState(false);

  async function handlePost() {
    if (!partyId) { toast({ title: "Select a supplier", variant: "destructive" }); return; }
    const rupees = parseFloat(amount);
    if (!Number.isFinite(rupees) || rupees <= 0) { toast({ title: "Amount must be greater than zero", variant: "destructive" }); return; }
    const taxRupees = inputTax.trim() === "" ? 0 : parseFloat(inputTax);
    if (!Number.isFinite(taxRupees) || taxRupees < 0) { toast({ title: "Invalid input tax amount", variant: "destructive" }); return; }
    if (!reason.trim()) { toast({ title: "A reason is required", variant: "destructive" }); return; }
    setBusy(true);
    try {
      const result = await postCommand<{ adjustment: { number: string } }>("/api/v1/supplier-adjustments", {
        supplierPartyId: partyId,
        kind,
        amount: rupees.toFixed(2),
        ...(taxRupees > 0 ? { inputTaxAdjustment: taxRupees.toFixed(2) } : {}),
        reason: reason.trim(),
        goodsReturn,
        businessDate: date || todayISO(),
      });
      toast({
        title: `${result.adjustment.number} posted`,
        description: `${kind === "DEBIT_NOTE" ? "Debit" : "Credit"} note · ${formatINR(parsePaise(amount))}`,
      });
      onClose();
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : "Adjustment failed", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Supplier adjustment</DialogTitle>
          <DialogDescription>
            Debit notes increase payables and input tax; credit notes reduce both. For physical goods
            returns, open the bill and use “Full purchase return” instead.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Supplier</Label>
            <Select value={partyId} onValueChange={setPartyId}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {suppliers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Kind</Label>
            <Select value={kind} onValueChange={(v) => setKind(v === "CREDIT_NOTE" ? "CREDIT_NOTE" : "DEBIT_NOTE")}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEBIT_NOTE">Debit note (increases payable)</SelectItem>
                <SelectItem value="CREDIT_NOTE">Credit note (reduces payable)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Amount (₹)</Label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="h-9 tnum"
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Input tax affected (₹)</Label>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={inputTax}
              onChange={(e) => setInputTax(e.target.value)}
              className="h-9 tnum"
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Reason</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. price correction on SA-IN-0021" />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Checkbox checked={goodsReturn} onCheckedChange={(v) => setGoodsReturn(v === true)} />
            Goods returned alongside this note (reduces inventory value)
          </label>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void handlePost()} disabled={busy}>
            <FileText className="h-4 w-4" />
            Post {kind === "DEBIT_NOTE" ? "debit note" : "credit note"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
