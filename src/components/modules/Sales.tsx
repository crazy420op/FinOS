"use client";

import { useState, useCallback } from "react";
import { useStore } from "@/lib/store";
import { useTriggerDialog } from "@/hooks/useTriggerDialog";
import { SectionCard, StatusBadge, EmptyState, Pill } from "@/components/fui";
import { formatINR, formatDate, formatQty, todayISO, splitTax, parsePaise, daysBetween, addDays } from "@/lib/money";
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
import { Plus, Search, FileText, Trash2, Printer, Share2, Download, ReceiptText, MapPin } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { postCommand } from "@/lib/commandClient";

interface DraftLine {
  itemId: string;
  qty: string;
  rate: string;
}

export function Sales() {
  const state = useStore();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [showCreate, setShowCreate] = useState(false);
  const [viewInvoice, setViewInvoice] = useState<string | null>(null);

  // Open the create dialog when the command palette / keyboard chord asks.
  useTriggerDialog("newInvoice", useCallback(() => setShowCreate(true), []));

  const invoices = state.invoices
    .filter((i) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "overdue") {
        const party = state.parties.find((p) => p.id === i.partyId);
        return addDays(i.date, party?.creditDays ?? 30) < todayISO() && i.allocated < i.total;
      }
      if (statusFilter === "unpaid") return i.allocated === 0;
      if (statusFilter === "partial") return i.allocated > 0 && i.allocated < i.total;
      if (statusFilter === "paid") return i.allocated >= i.total;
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

  const totalOutstanding = invoices.reduce((s, i) => s + (i.total - i.allocated), 0);
  const totalBilled = invoices.reduce((s, i) => s + i.total, 0);
  const totalCollected = invoices.reduce((s, i) => s + i.allocated, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Sales</h1>
          <p className="text-sm text-muted-foreground">
            Create, post and share invoices. One numbered document, balanced journal, tax lines and stock movement.
          </p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4" />
          New invoice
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
            <p className="text-xs text-muted-foreground">{invoices.length} invoices</p>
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

      <SectionCard
        title="Invoices"
        description={`${invoices.length} invoice${invoices.length !== 1 ? "s" : ""}`}
        right={
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search invoice no / party…"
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
                  const balance = inv.total - inv.allocated;
                  const party = state.parties.find((p) => p.id === inv.partyId);
                  const isOverdue =
                    balance > 0 && addDays(inv.date, party?.creditDays ?? 30) < todayISO();
                  const state2 =
                    balance <= 0 ? "paid" : isOverdue ? "overdue" : inv.allocated > 0 ? "partial" : "unpaid";
                  return (
                    <TableRow
                      key={inv.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setViewInvoice(inv.id)}
                    >
                      <TableCell className="font-mono text-xs font-medium">{inv.number}</TableCell>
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
                      <TableCell className="text-muted-foreground">→</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      {showCreate && <CreateInvoiceDialog onClose={() => setShowCreate(false)} />}
      {viewInvoice && (
        <ViewInvoiceDialog
          invoiceId={viewInvoice}
          onClose={() => setViewInvoice(null)}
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
            <Label className="text-xs">Invoice date</Label>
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
}: {
  invoiceId: string;
  onClose: () => void;
}) {
  const state = useStore();
  const attachIrn = useStore((s) => s.attachIrn);
  const { toast } = useToast();
  const [irnBusy, setIrnBusy] = useState(false);
  const invoice = state.invoices.find((i) => i.id === invoiceId);
  if (!invoice) return null;
  const party = state.parties.find((p) => p.id === invoice.partyId);
  const balance = invoice.total - invoice.allocated;
  const relatedReceipts = state.receipts.filter((r) => r.invoiceIds.includes(invoice.id));
  const relatedJournal = state.journals.find((j) => j.refId === invoice.id && j.source === "sales.post");
  const cogsJournal = state.journals.find((j) => j.refId === invoice.id && j.source === "sales.cogs");

  const handleDownloadPdf = () => {
    window.open(
      `/api/v1/invoices/${invoice.id}/pdf`,
      "_blank",
    );
    toast({ title: "PDF generated", description: `${invoice.number}.pdf opened in a new tab` });
  };

  const handleCreditNote = async () => {
    const reason = window.prompt("Reason for the credit note");
    if (!reason?.trim()) return;
    if (invoice.lines.some((line) => !line.id)) { toast({ title: "Invoice line IDs are missing", variant: "destructive" }); return; }
    try {
      await postCommand(`/api/v1/invoices/${invoice.id}/credit-notes`, { businessDate: todayISO(), reason: reason.trim(), lines: invoice.lines.map((line) => ({ invoiceLineId: line.id, quantity: String(line.qty) })) });
      toast({ title: "Credit note posted" }); onClose();
    } catch (error) { toast({ title: error instanceof Error ? error.message : "Credit note failed", variant: "destructive" }); }
  };

  const handleGenerateIrn = async () => {
    setIrnBusy(true);
    try {
      const res = await fetch("/api/v1/einvoice", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": document.cookie.split("; ").find((part) => part.startsWith("finos_csrf="))?.slice(11) ?? "" },
        body: JSON.stringify({ invoiceId: invoice.id }),
      });
      const json = await res.json();
      if (json.data?.ok && json.data.response?.Irn) {
        attachIrn(invoice.id, {
          irn: json.data.response.Irn,
          ackNo: json.data.response.AckNo,
          ackDt: json.data.response.AckDt,
        });
        toast({
          title: "IRN generated",
          description: `Ack ${json.data.response.AckNo} · e-invoice QR now on the PDF`,
        });
      } else {
        toast({
          title: "E-invoice validation failed",
          description: json.data?.response?.InfoDtls?.StatusDesc ?? json.data?.errors?.map((e: { message: string }) => e.message).join("; ") ?? "Unknown error",
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({ title: "IRN request failed", description: String(e), variant: "destructive" });
    } finally {
      setIrnBusy(false);
    }
  };

  return (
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
            <StatusBadge status={balance <= 0 ? "paid" : invoice.allocated > 0 ? "partial" : "unpaid"} />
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
              {invoice.status === "posted" && <Button variant="outline" size="sm" onClick={() => void handleCreditNote()}>Full credit note</Button>}
              <Button variant="outline" size="sm" onClick={handleDownloadPdf}>
                <Download className="h-3.5 w-3.5" />
                PDF (UPI QR)
              </Button>
              {invoice.irn ? (
                <Button variant="outline" size="sm" onClick={handleDownloadPdf}>
                  <FileText className="h-3.5 w-3.5 text-success" />
                  E-invoice PDF
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleGenerateIrn}
                  disabled={irnBusy}
                  title="Generate IRN via the NIC-compatible simulator"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {irnBusy ? "Generating…" : "Generate IRN"}
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                Print
              </Button>
            </div>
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
