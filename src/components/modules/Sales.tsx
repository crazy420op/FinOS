"use client";

import { EvidenceCard } from "@/components/ai/EvidenceCard";
import { PartyContextStrip } from "@/components/ai/PartyContextStrip";
import { useState, useCallback, useEffect } from "react";
import { useStore } from "@/lib/store";
import { useTriggerDialog } from "@/hooks/useTriggerDialog";
import { SectionCard, StatusBadge, EmptyState, Pill } from "@/components/fui";
import { formatINR, formatDate, formatQty, todayISO, splitTax, parsePaise, daysBetween } from "@/lib/money";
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
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Plus, Search, FileText, Trash2, Printer, Share2, Download, ReceiptText, MapPin, Clock } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { csrfToken, postCommand } from "@/lib/commandClient";
import { invoiceOutstanding } from "@/lib/invoiceBalance";
import { queueInvoicePdfJob, useSessionPermissions } from "@/lib/client/backgroundJobs";
import { useBackgroundJob, type UseBackgroundJobReturn } from "@/hooks/useBackgroundJob";
import { BackgroundJobStatus } from "@/components/BackgroundJobStatus";

interface DraftLine {
  itemId: string;
  qty: string;
  rate: string;
}

export function Sales() {
  const state = useStore();
  const { toast } = useToast();
  const { hasPermission, loading: permissionsLoading } = useSessionPermissions();
  const canDraftInvoice = hasPermission("sales.draft");
  const pdfJob = useBackgroundJob({ kind: "INVOICE_PDF" });
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [showCreate, setShowCreate] = useState(false);
  const [viewInvoice, setViewInvoice] = useState<string | null>(null);
  const [tab, setTab] = useState("invoices");
  const copilotFilter = state.copilotFilter;
  const aiCollectionState =
    copilotFilter?.kind === "invoices" ? copilotFilter.collectionState : undefined;
  const effectiveStatusFilter = aiCollectionState ?? statusFilter;

  // Surface the list the assistant filtered when the user is on credit notes.
  useEffect(() => {
    if (copilotFilter?.kind === "invoices") setTab("invoices");
  }, [copilotFilter]);

  // A manual status choice replaces the assistant filter instead of combining
  // with it, so only one collection predicate is ever applied.
  function handleStatusFilterChange(value: string) {
    setStatusFilter(value);
    if (state.copilotFilter?.kind === "invoices") state.setCopilotFilter(undefined);
  }

  // Open the create dialog when the command palette / keyboard chord asks.
  useTriggerDialog("newInvoice", useCallback(() => setShowCreate(true), []));

  const invoices = state.invoices
    .filter((i) => {
      if (effectiveStatusFilter === "all") return true;
      if (effectiveStatusFilter === "overdue") {
        return Boolean(i.dueDate && i.dueDate < todayISO() && invoiceOutstanding(i) > 0);
      }
      if (effectiveStatusFilter === "unpaid") return i.allocated === 0 && (i.credited ?? 0) === 0;
      if (effectiveStatusFilter === "partial") return (i.allocated > 0 || (i.credited ?? 0) > 0) && invoiceOutstanding(i) > 0;
      if (effectiveStatusFilter === "paid") return invoiceOutstanding(i) === 0;
      return true;
    })
    .filter((i) => {
      if (!search) return true;
      const s = search.toLowerCase();
      return (
        i.number.toLowerCase().includes(s) ||
        i.partySnapshot.name.toLowerCase().includes(s)
      );
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

  const creditNotes = state.creditNotes.slice().sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

  const totalOutstanding = state.invoices.reduce((s, i) => s + invoiceOutstanding(i), 0);
  const totalBilled = state.invoices.reduce((s, i) => s + i.total, 0);
  const totalCollected = state.invoices.reduce((s, i) => s + i.allocated, 0);

  return (
    <div className="space-y-4">
      <EvidenceCard module="sales" />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Sales</h1>
          <p className="text-sm text-muted-foreground">
            Create, post and share invoices. One numbered document, balanced journal, tax lines and stock movement.
          </p>
        </div>
        {permissionsLoading ? (
          <span className="text-xs text-muted-foreground self-center">Checking role…</span>
        ) : canDraftInvoice ? (
          <Button onClick={() => setShowCreate(true)}>
            <Plus className="h-4 w-4" />
            New invoice
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground self-center italic">
            Invoice drafting requires sales.draft role
          </span>
        )}
      </div>

      {aiCollectionState && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-info/20 bg-info/5 px-3 py-2 text-sm">
          <span>
            Showing <span className="font-medium">{aiCollectionState}</span> invoices from the assistant.
          </span>
          <Button
            variant="link"
            className="h-auto px-0 text-xs"
            onClick={() => state.setCopilotFilter(undefined)}
          >
            Clear AI filter
          </Button>
        </div>
      )}

      {pdfJob.jobId && !viewInvoice && (
        <BackgroundJobStatus
          job={pdfJob.job}
          jobId={pdfJob.jobId}
          isPolling={pdfJob.isPolling}
          timedOut={pdfJob.timedOut}
          error={pdfJob.error}
          onRefresh={() => void pdfJob.manualRefresh()}
          onDismiss={pdfJob.dismiss}
        />
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Total billed
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum">{formatINR(totalBilled)}</p>
            <p className="text-xs text-muted-foreground">{state.invoices.length} invoices</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Collected
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-success">{formatINR(totalCollected)}</p>
            <p className="text-xs text-muted-foreground">
              {((totalCollected / (totalBilled || 1)) * 100).toFixed(0)}% of billed
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Outstanding
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">{formatINR(totalOutstanding)}</p>
            <p className="text-xs text-muted-foreground">across receivables</p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="invoices">Invoices ({invoices.length})</TabsTrigger>
          <TabsTrigger value="credit-notes">Credit Notes ({creditNotes.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="invoices">
      <SectionCard
        title="Invoices"
        description={`${invoices.length} invoice${invoices.length !== 1 ? "s" : ""}`}
        right={
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search invoices"
                placeholder="Search invoice no / party…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-9 w-56 pl-8 text-sm"
              />
            </div>
            <Select value={effectiveStatusFilter} onValueChange={handleStatusFilterChange}>
              <SelectTrigger className="h-9 w-[140px] text-sm" aria-label="Invoice status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All status</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
                <SelectItem value="partial">Partial</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
        bodyClassName="p-0"
      >
        {invoices.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={ReceiptText}
              title="No invoices found"
              description="Try adjusting the filters or create a new invoice."
              action={
                <Button onClick={() => setShowCreate(true)} size="sm">
                  <Plus className="h-4 w-4" />
                  New invoice
                </Button>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[120px]">Number</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Party</TableHead>
                  <TableHead>Place of supply</TableHead>
                  <TableHead className="text-right">Taxable</TableHead>
                  <TableHead className="text-right">Tax</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv) => {
                  const balance = invoiceOutstanding(inv);
                  const isOverdue = balance > 0 && Boolean(inv.dueDate && inv.dueDate < todayISO());
                  const state2 =
                    balance <= 0 ? "paid" : isOverdue ? "overdue" : inv.allocated > 0 || (inv.credited ?? 0) > 0 ? "partial" : "unpaid";
                  return (
                    <TableRow
                      key={inv.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setViewInvoice(inv.id)}
                    >
                      <TableCell className="font-mono text-xs font-medium">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewInvoice(inv.id);
                          }}
                          aria-label={`Open invoice ${inv.number}`}
                          className="rounded-xs text-left font-mono text-xs font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {inv.number}
                        </button>
                      </TableCell>
                      <TableCell className="text-sm">{formatDate(inv.date)}</TableCell>
                      <TableCell className="text-sm font-medium">{inv.partySnapshot.name}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {inv.partySnapshot.placeOfSupply}
                        {inv.isInterState && (
                          <Pill tone="info" className="ml-1">IGST</Pill>
                        )}
                      </TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inv.taxable)}</TableCell>
                      <TableCell className="text-right text-xs tnum text-muted-foreground">
                        {formatINR(inv.cgst + inv.sgst + inv.igst)}
                      </TableCell>
                      <TableCell className="text-right text-sm font-semibold tnum">{formatINR(inv.total)}</TableCell>
                      <TableCell className="text-right text-sm tnum">
                        {balance > 0 ? (
                          <span className={isOverdue ? "text-destructive font-medium" : ""}>
                            {formatINR(balance)}
                          </span>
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
        <TabsContent value="credit-notes">
          <SectionCard
            title="Credit notes"
            description={`${creditNotes.length} credit note${creditNotes.length !== 1 ? "s" : ""} issued against posted invoices`}
            bodyClassName="p-0"
          >
            {creditNotes.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={ReceiptText}
                  title="No credit notes yet"
                  description="Open a posted invoice and choose Issue credit note to reverse all or part of a sale."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[130px]">Number</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Party</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">Tax</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {creditNotes.map((cn) => (
                      <TableRow key={cn.id}>
                        <TableCell className="font-mono text-xs font-medium">{cn.number}</TableCell>
                        <TableCell className="text-sm">{formatDate(cn.date)}</TableCell>
                        <TableCell className="font-mono text-xs">{state.invoices.find((invoice) => invoice.id === cn.invoiceId)?.number ?? "—"}</TableCell>
                        <TableCell className="text-sm font-medium">
                          {state.parties.find((p) => p.id === cn.partyId)?.name ?? "—"}
                        </TableCell>
                        <TableCell className="text-right text-sm tnum">{formatINR(cn.taxable)}</TableCell>
                        <TableCell className="text-right text-xs tnum text-muted-foreground">{formatINR(cn.tax)}</TableCell>
                        <TableCell className="text-right text-sm font-semibold tnum text-success">
                          −{formatINR(cn.total)}
                        </TableCell>
                        <TableCell className="max-w-[240px] truncate text-xs text-muted-foreground" title={cn.reason}>
                          {cn.reason}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>

      {showCreate && <CreateInvoiceDialog onClose={() => setShowCreate(false)} />}
      {viewInvoice && (
        <ViewInvoiceDialog
          invoiceId={viewInvoice}
          onClose={() => setViewInvoice(null)}
          onCreditPosted={() => setTab("credit-notes")}
          pdfJob={pdfJob}
        />
      )}
    </div>
  );
}

function CreateInvoiceDialog({ onClose }: { onClose: () => void }) {
  const state = useStore();
  const { toast } = useToast();
  const customers = state.parties.filter(
    (p) => p.type === "customer" || p.type === "both",
  );

  const [partyId, setPartyId] = useState<string>(customers[0]?.id ?? "");
  const [date, setDate] = useState(todayISO());
  // Guard against empty items array (fresh install / wiped DB) — without this,
  // state.items[0].id throws "Cannot read properties of undefined" during render.
  const firstItem = state.items[0];
  const [lines, setLines] = useState<DraftLine[]>(
    firstItem
      ? [{ itemId: firstItem.id, qty: "10", rate: String(firstItem.salePrice / 100) }]
      : [],
  );
  const [notes, setNotes] = useState("");

  const party = state.parties.find((p) => p.id === partyId);
  const interState =
    party && party.placeOfSupply.slice(0, 2) !== state.business.placeOfSupply.slice(0, 2);

  function addLine() {
    if (!firstItem) return;
    setLines([...lines, { itemId: firstItem.id, qty: "1", rate: String(firstItem.salePrice / 100) }]);
  }
  function removeLine(idx: number) {
    setLines(lines.filter((_, i) => i !== idx));
  }
  function updateLine(idx: number, field: keyof DraftLine, value: string) {
    setLines(lines.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));
  }

  // Compute totals preview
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
      toast({ title: "Select a customer", variant: "destructive" });
      return;
    }
    if (lines.length === 0) {
      toast({ title: "Add at least one line", variant: "destructive" });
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
      const inv = await postCommand<{ invoice: { number: string; partySnapshot: { name: string }; total: number } }>("/api/v1/invoices", {
        partyId, invoiceDate: date, placeOfSupply: party?.placeOfSupply ?? state.business.placeOfSupply,
        supplyType: interState ? "INTERSTATE" : "INTRASTATE", notes: notes.trim() || undefined,
        lines: cleanLines.map((line, index) => {
          const item = state.items.find((entry) => entry.id === line.itemId)!;
          return { id: crypto.randomUUID(), itemId: item.id, description: item.name, hsn: item.hsn,
            quantity: String(line.qty), unit: item.unit, unitPrice: (line.rate / 100).toFixed(2), discountRate: "0" };
        }),
      });
      toast({ title: `Invoice ${inv.invoice.number} posted`, description: `${inv.invoice.partySnapshot.name} · ${formatINR(inv.invoice.total)}` });
      onClose();
    } catch (error) { toast({ title: error instanceof Error ? error.message : "Invoice failed", variant: "destructive" }); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto scroll-slim">
        <DialogHeader>
          <DialogTitle>New invoice</DialogTitle>
          <DialogDescription>
            Posting freezes party snapshot, allocates the next invoice number under a database
            lock, creates an immutable journal and posts stock movements.
          </DialogDescription>
        </DialogHeader>

        <PartyContextStrip party={party} className="mb-4" />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Customer</Label>
            <Select value={partyId} onValueChange={setPartyId}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {customers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="new-invoice-date">Invoice date</Label>
            <Input
              id="new-invoice-date"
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
                <TableRow key={i}>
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
                      aria-label={`Line ${i + 1} quantity`}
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-xs">Notes (optional)</Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Internal note, delivery instructions, etc."
              className="min-h-[80px] text-sm"
            />
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Totals preview
            </p>
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Taxable value</dt>
                <dd className="tnum font-medium">{formatINR(taxable)}</dd>
              </div>
              {cgst > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">CGST</dt>
                  <dd className="tnum">{formatINR(cgst)}</dd>
                </div>
              )}
              {sgst > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">SGST</dt>
                  <dd className="tnum">{formatINR(sgst)}</dd>
                </div>
              )}
              {igst > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">IGST</dt>
                  <dd className="tnum">{formatINR(igst)}</dd>
                </div>
              )}
              <div className="mt-2 flex justify-between border-t border-border pt-2 text-base font-semibold">
                <dt>Grand total</dt>
                <dd className="tnum">{formatINR(grandTotal)}</dd>
              </div>
            </dl>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handlePost}>
            <FileText className="h-4 w-4" />
            Post invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ViewInvoiceDialog({
  invoiceId,
  onClose,
  onCreditPosted,
  pdfJob,
}: {
  invoiceId: string;
  onClose: () => void;
  onCreditPosted?: () => void;
  pdfJob: UseBackgroundJobReturn;
}) {
  const state = useStore();
  const attachIrn = useStore((s) => s.attachIrn);
  const { toast } = useToast();
  const { hasPermission } = useSessionPermissions();
  const canDraftPdf = hasPermission("sales.draft");
  const [irnBusy, setIrnBusy] = useState(false);
  const [showCreditNote, setShowCreditNote] = useState(false);
  const [isQueuingPdf, setIsQueuingPdf] = useState(false);
  const invoice = state.invoices.find((i) => i.id === invoiceId);
  if (!invoice) return null;
  const party = state.parties.find((p) => p.id === invoice.partyId);
  const balance = invoiceOutstanding(invoice);
  const relatedReceipts = state.receipts.filter((r) => r.invoiceIds.includes(invoice.id));
  const relatedJournal = state.journals.find((j) => j.refId === invoice.id && j.source === "INVOICE.post");
  const cogsJournal = state.journals.find((j) => j.refId === invoice.id && j.source === "STOCK_MOVEMENT.cogs");

  const handleDownloadPdf = () => {
    window.open(
      `/api/v1/invoices/${invoice.id}/pdf`,
      "_blank",
    );
    toast({ title: "PDF generated", description: `${invoice.number}.pdf opened in a new tab` });
  };

  const handleQueuePdf = async () => {
    setIsQueuingPdf(true);
    try {
      const res = await queueInvoicePdfJob(invoice.id);
      pdfJob.startTracking(res.jobId);
      toast({
        title: "Background PDF queued",
        description: "Your PDF is queued. A download link will appear when processing completes.",
      });
    } catch (e) {
      toast({
        title: "Failed to queue PDF",
        description: e instanceof Error ? e.message : "Unable to queue invoice PDF job",
        variant: "destructive",
      });
    } finally {
      setIsQueuingPdf(false);
    }
  };

  const handleCreditNote = () => setShowCreditNote(true);

  const handleGenerateIrn = async () => {
    setIrnBusy(true);
    try {
      const data = await postCommand<{
        ok: boolean;
        environment: "LIVE" | "SIMULATION";
        response?: { Irn?: string; AckNo?: number; AckDt?: string; InfoDtls?: { StatusDesc?: string } };
        irn?: string;
        ackNo?: number | string;
        ackDt?: string;
        errors?: Array<{ message: string }>;
      }>("/api/v1/einvoice", { invoiceId: invoice.id });

      const irnVal = data?.response?.Irn || data?.irn;
      const ackNoVal = Number(data?.response?.AckNo || data?.ackNo);
      const ackDtVal = data?.response?.AckDt || data?.ackDt;

      if (data?.ok && irnVal && data.environment === "SIMULATION") {
        toast({
          title: "Test IRN generated",
          description: "Simulation only. This is not a legal e-invoice and is excluded from invoice PDFs.",
        });
      } else if (data?.ok && irnVal && data.environment === "LIVE") {
        attachIrn(invoice.id, {
          irn: irnVal,
          ackNo: ackNoVal,
          ackDt: ackDtVal ?? new Date().toISOString(),
        });
        toast({
          title: "IRN generated",
          description: `Ack ${ackNoVal} · e-invoice QR now on the PDF`,
        });
      } else {
        toast({
          title: "E-invoice validation failed",
          description:
            data?.response?.InfoDtls?.StatusDesc ??
            data?.errors?.map((e) => e.message).join("; ") ??
            "Validation failed",
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({
        title: "IRN request failed",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setIrnBusy(false);
    }
  };

  return (
    <>
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto scroll-slim">
        <DialogHeader>
          <div className="flex items-start justify-between">
            <div>
              <DialogTitle className="font-mono">{invoice.number}</DialogTitle>
              <DialogDescription>
                Posted {formatDate(invoice.date)} · {invoice.partySnapshot.name}
              </DialogDescription>
              {invoice.irn && (
                <div className="mt-1.5 flex items-center gap-1.5">
                  <Pill tone="success">
                    <FileText className="h-3 w-3" /> E-INVOICED
                  </Pill>
                  <span className="font-mono text-[10px] text-muted-foreground" title={invoice.irn}>
                    IRN {invoice.irn.slice(0, 16)}… · Ack {invoice.irnAckNo}
                  </span>
                </div>
              )}
            </div>
            <StatusBadge status={balance <= 0 ? "paid" : invoice.allocated > 0 || (invoice.credited ?? 0) > 0 ? "partial" : "unpaid"} />
          </div>
        </DialogHeader>

        <Tabs defaultValue="invoice">
          <TabsList>
            <TabsTrigger value="invoice">Invoice</TabsTrigger>
            <TabsTrigger value="ledger">Ledger entries</TabsTrigger>
            <TabsTrigger value="payments">Receipts ({relatedReceipts.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="invoice" className="space-y-4">
            <div className="grid grid-cols-2 gap-4 rounded-lg border border-border p-4">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Seller</p>
                <p className="text-sm font-semibold">{state.business.legalName}</p>
                <p className="text-xs text-muted-foreground">GSTIN {state.business.gstin}</p>
                <p className="text-xs text-muted-foreground">{state.business.city}, {state.business.state}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Buyer</p>
                <p className="text-sm font-semibold">{invoice.partySnapshot.name}</p>
                <p className="text-xs text-muted-foreground">
                  GSTIN {invoice.partySnapshot.gstin ?? "—"}
                </p>
                <p className="text-xs text-muted-foreground">
                  Place of supply {invoice.partySnapshot.placeOfSupply}
                </p>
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
                  {invoice.lines.map((l, i) => (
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
                  <dd className="tnum">{formatINR(invoice.taxable)}</dd>
                </div>
                {invoice.cgst > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">CGST</dt>
                    <dd className="tnum">{formatINR(invoice.cgst)}</dd>
                  </div>
                )}
                {invoice.sgst > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">SGST</dt>
                    <dd className="tnum">{formatINR(invoice.sgst)}</dd>
                  </div>
                )}
                {invoice.igst > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">IGST</dt>
                    <dd className="tnum">{formatINR(invoice.igst)}</dd>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-1.5 text-base font-semibold">
                  <dt>Total</dt>
                  <dd className="tnum">{formatINR(invoice.total)}</dd>
                </div>
                <div className="flex justify-between pt-1">
                  <dt className="text-muted-foreground">Allocated</dt>
                  <dd className="tnum text-success">{formatINR(invoice.allocated)}</dd>
                </div>
                <div className="flex justify-between font-medium">
                  <dt>Balance due</dt>
                  <dd className="tnum text-destructive">{formatINR(balance)}</dd>
                </div>
              </dl>
            </div>

            {invoice.notes && (
              <div className="rounded-md bg-muted/50 p-3 text-xs">
                <p className="font-medium">Notes</p>
                <p className="text-muted-foreground">{invoice.notes}</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {invoice.status === "posted" && (
                <Button variant="outline" size="sm" onClick={handleCreditNote}>
                  <ReceiptText className="h-3.5 w-3.5" />
                  Issue credit note
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={handleDownloadPdf}>
                <Download className="h-3.5 w-3.5" />
                PDF (UPI QR)
              </Button>
              {canDraftPdf ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleQueuePdf}
                  disabled={isQueuingPdf || pdfJob.isPolling}
                  title="Prepare PDF in background via durable worker"
                >
                  <Clock className="h-3.5 w-3.5" />
                  {isQueuingPdf ? "Queuing PDF…" : "Prepare PDF in background"}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground self-center italic">
                  An owner, accountant or staff member can prepare invoice PDFs.
                </span>
              )}
              {invoice.irn ? (
                <Button variant="outline" size="sm" onClick={handleDownloadPdf}>
                  <FileText className="h-3.5 w-3.5 text-success" />
                  E-invoice PDF
                </Button>
              ) : process.env.NODE_ENV !== "production" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleGenerateIrn}
                  disabled={irnBusy}
                  title="Generate IRN via the NIC-compatible simulator"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {irnBusy ? "Generating…" : "Generate test IRN"}
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                Print
              </Button>
            </div>

            {pdfJob.jobId && (!pdfJob.job?.aggregateId || pdfJob.job.aggregateId === invoice.id) && (
              <div className="pt-2">
                <BackgroundJobStatus
                  job={pdfJob.job}
                  jobId={pdfJob.jobId}
                  isPolling={pdfJob.isPolling}
                  timedOut={pdfJob.timedOut}
                  error={pdfJob.error}
                  onRefresh={() => void pdfJob.manualRefresh()}
                  onDismiss={pdfJob.dismiss}
                />
              </div>
            )}
          </TabsContent>

          <TabsContent value="ledger" className="space-y-3">
            {relatedJournal && (
              <JournalEntryCard journal={relatedJournal} accounts={state.accounts} />
            )}
            {cogsJournal && (
              <JournalEntryCard journal={cogsJournal} accounts={state.accounts} />
            )}
            <div className="rounded-md bg-info/5 border border-info/20 p-3 text-xs text-info">
              <p>
                COGS for this invoice was <strong>{formatINR(invoice.cogs)}</strong> at moving
                average cost. Gross profit recognised: <strong>{formatINR(invoice.taxable - invoice.cogs)}</strong>.
              </p>
            </div>
          </TabsContent>

          <TabsContent value="payments" className="space-y-2">
            {relatedReceipts.length === 0 ? (
              <EmptyState icon={FileText} title="No receipts yet" description="Allocations will appear here once this invoice is collected." />
            ) : (
              relatedReceipts.map((r) => (
                <div key={r.id} className="rounded-lg border border-border p-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-mono text-sm font-medium">{r.number}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(r.date)} · {r.method.toUpperCase()} · {r.providerRef ?? "—"}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="tnum text-sm font-semibold">{formatINR(r.amount)}</p>
                      <StatusBadge status={r.status} />
                    </div>
                  </div>
                </div>
              ))
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
    {showCreditNote && (
      <IssueCreditNoteDialog
        invoice={invoice}
        onClose={() => setShowCreditNote(false)}
        onPosted={() => {
          setShowCreditNote(false);
          onClose();
          // postCommand has already refreshed the store from /api/v1/state,
          // so the credit-notes tab below renders the just-posted note.
          onCreditPosted?.();
        }}
      />
    )}
    </>
  );
}

function IssueCreditNoteDialog({
  invoice,
  onClose,
  onPosted,
}: {
  invoice: import("@/lib/types").Invoice;
  onClose: () => void;
  onPosted: () => void;
}) {
  const { toast } = useToast();
  const creditNotes = useStore((state) => state.creditNotes);
  const priorNotes = creditNotes.filter((note) => note.invoiceId === invoice.id);
  const remainingByLine = new Map(invoice.lines.filter((line) => line.id).map((line) => [line.id!, Math.max(0, line.qty - priorNotes.flatMap((note) => note.lines).filter((creditedLine) => creditedLine.invoiceLineId === line.id).reduce((sum, creditedLine) => sum + creditedLine.quantity, 0))]));
  // The domain rejects a credit note dated before its invoice — clamp the default.
  const [businessDate, setBusinessDate] = useState(() => {
    const today = todayISO();
    return today < invoice.date ? invoice.date : today;
  });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  // Stable for the life of this dialog: the server returns the existing note
  // when the same creditNoteId is retried, so a dropped response or a
  // double-submit cannot post the same credit note twice.
  const [creditNoteId] = useState(() => crypto.randomUUID());
  const [quantities, setQuantities] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const line of invoice.lines) if (line.id) initial[line.id] = String(remainingByLine.get(line.id) ?? line.qty);
    return initial;
  });

  // Lines without ids cannot be addressed to the server (it keys on
  // invoiceLineId) — surface them instead of silently dropping them.
  const missingIds = invoice.lines.filter((line) => !line.id).length;
  const rows = invoice.lines
    .filter((line) => line.id)
    .map((line) => {
      const raw = (quantities[line.id!] ?? "").trim();
      const qty = raw === "" ? 0 : parseFloat(raw);
      return { line, raw, qty };
    });
  const credited = rows.filter((r) => r.qty > 0);

  // Partial quantities: 0 (or blank) means "keep this line on the invoice",
  // anything between 0 and the invoiced qty credits part of the line.
  const validationError = (() => {
    if (!businessDate) return "Select a credit note date";
    if (businessDate < invoice.date) return "Credit note date cannot precede the invoice date";
    if (!reason.trim()) return "A reason is required";
    if (rows.length === 0) return "This invoice has no lines with ids, so no credit note can be issued against it";
    if (rows.some((r) => Number.isNaN(r.qty))) return "Credit quantities must be numbers";
    if (rows.some((r) => r.qty < 0)) return "Credit quantities cannot be negative — use 0 to keep a line on the invoice";
    const over = rows.find((r) => r.qty > (remainingByLine.get(r.line.id!) ?? r.line.qty));
    if (over) return `Credit quantity for “${over.line.description}” exceeds the remaining quantity`;
    if (credited.length === 0) return "Credit at least one line — set a quantity above 0";
    return null;
  })();

  async function handlePost() {
    if (validationError) {
      toast({ title: validationError, variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      // Only the endpoint may create a credit note — no journal is ever built here.
      // postCommand refreshes the store from /api/v1/state before resolving,
      // so on success the credit-notes tab shows the authoritative result.
      const result = await postCommand<{ creditNote: { number: string; totals: { total: string } } }>(
        `/api/v1/invoices/${invoice.id}/credit-notes`,
        {
          businessDate,
          reason: reason.trim(),
          creditNoteId,
          lines: credited.map((r) => ({ invoiceLineId: r.line.id!, quantity: r.raw })),
        },
      );
      toast({
        title: `Credit note ${result.creditNote.number} posted`,
        description: `${invoice.number} · ${formatINR(parsePaise(result.creditNote.totals.total))} credited`,
      });
      onPosted();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Credit note failed";
      // The server also rejects when previous credit notes have already
      // consumed the line — the snapshot carries no per-line credited qty,
      // so that check can only happen server-side. Point the user at it.
      const consumed = /exceeds.*available/i.test(message);
      toast({
        title: message,
        description: consumed
          ? "Previous credit notes may already have consumed part of this line. Reduce the quantity and retry."
          : undefined,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto scroll-slim">
        <DialogHeader>
          <DialogTitle>Issue credit note</DialogTitle>
          <DialogDescription>
            Crediting reverses sales and output tax in proportion to the quantity you return, on the
            original invoice&apos;s tax treatment. The server computes taxable value, tax and totals —
            nothing is recalculated here — then restores stock and posts the reversal journal.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Credit note date</Label>
            <Input
              type="date"
              value={businessDate}
              min={invoice.date}
              disabled={busy}
              onChange={(e) => setBusinessDate(e.target.value)}
              className="h-9"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Reason</Label>
            <Input
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. damaged goods returned on line 2"
            />
          </div>
        </div>

        <div className="rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead className="text-right w-28">Available qty</TableHead>
                <TableHead className="w-36">Credit qty</TableHead>
                <TableHead className="text-right w-32">Original total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ line, qty }) => (
                <TableRow key={line.id}>
                  <TableCell>
                    <p className="text-sm font-medium">{line.description}</p>
                    <p className="font-mono text-xs text-muted-foreground">{line.hsn}</p>
                    {qty > 0 && qty < (remainingByLine.get(line.id!) ?? line.qty) && (
                      <Pill tone="info" className="mt-1">Partial credit</Pill>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm tnum">{formatQty(remainingByLine.get(line.id!) ?? line.qty)}</TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      max={remainingByLine.get(line.id!) ?? line.qty}
                      value={quantities[line.id!] ?? ""}
                      disabled={busy}
                      onChange={(e) =>
                        setQuantities((prev) => ({ ...prev, [line.id!]: e.target.value }))
                      }
                      className="h-9 tnum"
                    />
                  </TableCell>
                  <TableCell className="text-right text-sm tnum">
                    {qty > 0 ? formatINR(line.total) : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          Lines left at 0 are kept on the invoice. Available quantity excludes prior credit notes.
          The server checks the remaining quantity again when posting.
          {missingIds > 0 && (
            <span className="mt-1 block text-destructive">
              {missingIds} line{missingIds !== 1 ? "s" : ""} without ids cannot be credited.
            </span>
          )}
        </div>

        {validationError && !busy && (
          <p className="text-xs font-medium text-destructive">{validationError}</p>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void handlePost()} disabled={busy || validationError !== null}>
            <ReceiptText className="h-4 w-4" />
            {busy ? "Posting…" : "Post credit note"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function JournalEntryCard({
  journal,
  accounts,
}: {
  journal: import("@/lib/types").Journal;
  accounts: import("@/lib/types").Account[];
}) {
  return (
    <div className="rounded-lg border border-border">
      <div className="border-b border-border px-3 py-2">
        <p className="text-sm font-medium">{journal.description}</p>
        <p className="text-xs text-muted-foreground">
          {journal.number} · {journal.source} · {formatDate(journal.date)}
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
          {journal.lines.map((l, i) => {
            const acc = accounts.find((a) => a.code === l.accountCode);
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
  );
}
