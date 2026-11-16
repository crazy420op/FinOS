"use client";

import { EvidenceCard } from "@/components/ai/EvidenceCard";
import { PartyContextStrip } from "@/components/ai/PartyContextStrip";
import { useState, useCallback } from "react";
import { useStore } from "@/lib/store";
import { csrfToken, postCommand } from "@/lib/commandClient";
import { invoiceOutstanding } from "@/lib/invoiceBalance";
import { useTriggerDialog } from "@/hooks/useTriggerDialog";
import { SectionCard, StatusBadge, EmptyState, Pill } from "@/components/fui";
import { formatINR, formatDate, todayISO, parsePaise } from "@/lib/money";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Plus, Search, Wallet, ArrowDownRight, ArrowUpRight, Landmark, Clock, MessageCircle, ShieldCheck } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { queueReminderJob, useSessionPermissions } from "@/lib/client/backgroundJobs";
import { useBackgroundJob } from "@/hooks/useBackgroundJob";
import { BackgroundJobStatus } from "@/components/BackgroundJobStatus";

export function Collections() {
  const state = useStore();
  const verifyReceipt = useStore((s) => s.verifyReceipt);
  const { toast } = useToast();
  const { hasPermission, loading: permissionsLoading } = useSessionPermissions();
  const canRecordReminder = hasPermission("collect.record");
  const canCreateReceipt = hasPermission("collect.record");
  const reminderJob = useBackgroundJob({ kind: "REMINDER" });
  const [remindingId, setRemindingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [tab, setTab] = useState("receipts");

  // Open the create dialog when the command palette / keyboard chord asks.
  useTriggerDialog("newReceipt", useCallback(() => setShowCreate(true), []));

  const handleQueueReminder = async (invoiceId: string, channel: "WHATSAPP" | "SMS" = "WHATSAPP") => {
    setRemindingId(invoiceId);
    try {
      const res = await queueReminderJob(invoiceId, channel);
      reminderJob.startTracking(res.jobId);
      toast({
        title: "Reminder queued",
        description: "Awaiting processing. Check the status here; no message delivery is confirmed yet.",
      });
    } catch (e) {
      toast({
        title: "Could not queue reminder",
        description: e instanceof Error ? e.message : "Failed to queue reminder job",
        variant: "destructive",
      });
    } finally {
      setRemindingId(null);
    }
  };

  const handleVerifyReceipt = async (receiptId: string) => {
    try {
      const receipt = state.receipts.find((r) => r.id === receiptId);
      const txnRef = receipt?.providerRef ?? receipt?.number ?? receiptId;
      const res = await fetch("/api/v1/upi-link/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken() },
        body: JSON.stringify({ txnRef, receiptId }),
      });
      const json = await res.json();
      if (json.data?.verified) {
        // Apply the gateway verdict locally (upi-link/verify doesn't mutate the
        // workspace): mark the receipt verified with the provider ref.
        verifyReceipt(json.data.receiptId, json.data.providerRef);
        toast({
          title: "Simulation matched receipt",
          description: `Test UPI txn ${json.data.upiTxnId} matched receipt ${json.data.receiptNumber}. No gateway confirmation was made.`,
        });
      } else {
        toast({
          title: "Verification failed",
          description: json.error?.message ?? json.data?.reason ?? "Unknown error",
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({ title: "Verification request failed", description: String(e), variant: "destructive" });
    }
  };

  const receipts = [...state.receipts]
    .filter((r) => {
      if (!search) return true;
      const s = search.toLowerCase();
      const party = state.parties.find((p) => p.id === r.partyId);
      return r.number.toLowerCase().includes(s) || (party?.name.toLowerCase().includes(s) ?? false);
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

  const payments = [...state.payments]
    .filter((p) => {
      if (!search) return true;
      const s = search.toLowerCase();
      const party = state.parties.find((pp) => pp.id === p.partyId);
      return p.number.toLowerCase().includes(s) || (party?.name.toLowerCase().includes(s) ?? false);
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));

  const totalCollected = receipts.reduce((s, r) => s + r.amount, 0);
  const totalUnallocated = receipts.reduce((s, r) => s + Math.max(0, r.amount - r.allocated), 0);
  const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
  const netCash = totalCollected - totalPaid;

  const outstandingInvoices = state.invoices.filter((i) => i.status === "posted" && invoiceOutstanding(i) > 0);
  const outstandingBills = state.bills.filter((b) => Math.max(0, b.total - b.allocated - (b.returned ?? 0)) > 0);

  return (
    <div className="space-y-4">
      <EvidenceCard module="collections" />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Collections</h1>
          <p className="text-sm text-muted-foreground">
            Receive from customers and pay suppliers. Verified receipts are allocated once; ambiguous amounts go to review.
          </p>
        </div>
        <div className="flex gap-2 items-center">
          <Button variant="outline" onClick={() => setShowPayment(true)}>
            <ArrowUpRight className="h-4 w-4" />
            Pay supplier
          </Button>
          {permissionsLoading ? (
            <span className="text-xs text-muted-foreground self-center">Checking role…</span>
          ) : canCreateReceipt ? (
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="h-4 w-4" />
              Record receipt
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground self-center italic">
              Ask an owner, accountant or staff member to record a receipt.
            </span>
          )}
        </div>
      </div>

      {reminderJob.jobId && (
        <BackgroundJobStatus
          job={reminderJob.job}
          jobId={reminderJob.jobId}
          isPolling={reminderJob.isPolling}
          timedOut={reminderJob.timedOut}
          error={reminderJob.error}
          onRefresh={() => void reminderJob.manualRefresh()}
          onDismiss={reminderJob.dismiss}
        />
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Collected
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-success">{formatINR(totalCollected)}</p>
            <p className="text-xs text-muted-foreground">{receipts.length} receipts</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Unallocated receipts
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-warning">{formatINR(totalUnallocated)}</p>
            <p className="text-xs text-muted-foreground">awaiting allocation</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Paid out
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">{formatINR(totalPaid)}</p>
            <p className="text-xs text-muted-foreground">{payments.length} payments</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Net cash impact
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className={`text-2xl font-semibold tnum ${netCash >= 0 ? "text-success" : "text-destructive"}`}>{formatINR(netCash)}</p>
            <p className="text-xs text-muted-foreground">all receipts minus payments</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-sm">Reconciliation summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between"><span className="text-muted-foreground">Fully allocated</span><Pill tone="success">{receipts.filter((receipt) => receipt.allocated === receipt.amount).length}</Pill></div>
            <div className="flex items-center justify-between"><span className="text-muted-foreground">Partially allocated</span><Pill tone="warning">{receipts.filter((receipt) => receipt.allocated > 0 && receipt.allocated < receipt.amount).length}</Pill></div>
            <div className="flex items-center justify-between"><span className="text-muted-foreground">Unallocated</span><Pill tone="danger">{receipts.filter((receipt) => receipt.allocated === 0).length}</Pill></div>
            <div className="rounded-md bg-info/5 border border-info/20 p-2 text-xs text-info">
              <p>
                Per build plan §7: only auto-allocate when identifiers establish ownership. Same-amount ambiguous receipts route to review.
              </p>
            </div>
          </CardContent>
        </Card>

        <SectionCard
          title="Outstanding"
          description="Open receivables and payables"
          className="lg:col-span-2"
          bodyClassName="p-0"
        >
          <Tabs value={tab} onValueChange={setTab}>
            <div className="border-b border-border px-3 pt-2">
              <TabsList className="bg-transparent">
                <TabsTrigger value="receipts" className="data-[state=active]:bg-muted">
                  Receivables ({outstandingInvoices.length})
                </TabsTrigger>
                <TabsTrigger value="payments" className="data-[state=active]:bg-muted">
                  Payables ({outstandingBills.length})
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="receipts" className="m-0">
              <div className="max-h-80 overflow-y-auto scroll-slim">
                <Table>
                  <TableHeader className="sticky top-0 bg-card">
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Party</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                      <TableHead className="text-right">Remind</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {outstandingInvoices.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5}>
                          <EmptyState icon={Wallet} title="All settled" description="No open receivables." />
                        </TableCell>
                      </TableRow>
                    ) : (
                      outstandingInvoices.map((inv) => {
                        const party = state.parties.find((p) => p.id === inv.partyId);
                        return (
                          <TableRow key={inv.id}>
                            <TableCell className="font-mono text-xs">{inv.number}</TableCell>
                            <TableCell className="text-sm">{party?.name}</TableCell>
                            <TableCell className="text-right text-sm tnum">{formatINR(inv.total)}</TableCell>
                            <TableCell className="text-right text-sm tnum font-medium text-warning">
                              {formatINR(invoiceOutstanding(inv))}
                            </TableCell>
                            <TableCell className="text-right">
                              {permissionsLoading ? (
                                <span className="text-[11px] text-muted-foreground">…</span>
                              ) : canRecordReminder ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 gap-1 text-xs text-foreground hover:text-foreground"
                                  disabled={remindingId === inv.id || !party?.phone}
                                  title={party?.phone ? `Queue reminder job for ${party.name}` : "Party has no phone number"}
                                  onClick={() => void handleQueueReminder(inv.id, "WHATSAPP")}
                                >
                                  <Clock className="h-3.5 w-3.5" />
                                  {remindingId === inv.id ? "Queuing…" : "Queue reminder"}
                                </Button>
                              ) : (
                                <span className="text-[11px] text-muted-foreground italic" title="Reminders require collect.record role">
                                  Read-only
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
            <TabsContent value="payments" className="m-0">
              <div className="max-h-80 overflow-y-auto scroll-slim">
                <Table>
                  <TableHeader className="sticky top-0 bg-card">
                    <TableRow>
                      <TableHead>Bill</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {outstandingBills.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4}>
                          <EmptyState icon={Landmark} title="All settled" description="No open payables." />
                        </TableCell>
                      </TableRow>
                    ) : (
                      outstandingBills.map((b) => {
                        const party = state.parties.find((p) => p.id === b.partyId);
                        return (
                          <TableRow key={b.id}>
                            <TableCell className="font-mono text-xs">{b.number}</TableCell>
                            <TableCell className="text-sm">{party?.name}</TableCell>
                            <TableCell className="text-right text-sm tnum">{formatINR(b.total)}</TableCell>
                            <TableCell className="text-right text-sm tnum font-medium text-destructive">
                              {formatINR(Math.max(0, b.total - b.allocated - (b.returned ?? 0)))}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
          </Tabs>
        </SectionCard>
      </div>

      <SectionCard
        title="Transactions"
        right={
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search no / party…"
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
                <TableHead className="w-[120px]">Number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Party</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...receipts.map((r) => ({ ...r, kind: "receipt" as const })), ...payments.map((p) => ({ ...p, kind: "payment" as const }))]
                .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
                .map((t) => {
                  const party = state.parties.find((p) => p.id === t.partyId);
                  return (
                    <TableRow key={t.id}>
                      <TableCell className="font-mono text-xs font-medium">{t.number}</TableCell>
                      <TableCell className="text-sm">{formatDate(t.date)}</TableCell>
                      <TableCell className="text-sm">{party?.name ?? "—"}</TableCell>
                      <TableCell>
                        {t.kind === "receipt" ? (
                          <Pill tone="success"><ArrowDownRight className="h-3 w-3" /> Receipt</Pill>
                        ) : (
                          <Pill tone="danger"><ArrowUpRight className="h-3 w-3" /> Payment</Pill>
                        )}
                      </TableCell>
                      <TableCell className="text-xs uppercase">{t.method}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{t.kind === "receipt" ? (t.providerRef ?? "—") : "—"}</TableCell>
                      <TableCell className={`text-right text-sm font-semibold tnum ${t.kind === "receipt" ? "text-success" : "text-destructive"}`}>
                        {t.kind === "receipt" ? "+" : "−"}{formatINR(t.amount)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={t.status} />
                          {process.env.NODE_ENV !== "production" && t.kind === "receipt" && t.status === "pending" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 gap-1 px-2 text-[11px] text-info hover:text-info"
                              title="Simulate UPI gateway webhook verification"
                              onClick={() => handleVerifyReceipt(t.id)}
                            >
                              <ShieldCheck className="h-3 w-3" />
                              Simulate check
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
            </TableBody>
          </Table>
        </div>
      </SectionCard>

      {showCreate && <RecordReceiptDialog onClose={() => setShowCreate(false)} />}
      {showPayment && <RecordPaymentDialog onClose={() => setShowPayment(false)} />}
    </div>
  );
}

function RecordReceiptDialog({ onClose }: { onClose: () => void }) {
  const state = useStore();
  const { toast } = useToast();

  const customers = state.parties.filter((p) => p.type === "customer" || p.type === "both");
  const [partyId, setPartyId] = useState<string>(customers[0]?.id ?? "");
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"upi" | "rtgs" | "cheque" | "cash" | "bank">("upi");
  const [providerRef, setProviderRef] = useState("");
  const [selectedInvoices, setSelectedInvoices] = useState<string[]>([]);

  const party = state.parties.find((p) => p.id === partyId);

  const partyInvoices = state.invoices
    .filter((i) => i.partyId === partyId && invoiceOutstanding(i) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const amountPaise = parsePaise(amount);
  const selectedTotal = state.invoices
    .filter((i) => selectedInvoices.includes(i.id))
    .reduce((s, i) => s + invoiceOutstanding(i), 0);

  function toggleInvoice(id: string) {
    setSelectedInvoices((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleSave() {
    if (!partyId) {
      toast({ title: "Select a customer", variant: "destructive" });
      return;
    }
    if (amountPaise <= 0) {
      toast({ title: "Enter a valid amount", variant: "destructive" });
      return;
    }
    if (selectedInvoices.length === 0) {
      toast({ title: "Select at least one invoice to allocate", variant: "destructive" });
      return;
    }
    if (amountPaise > selectedTotal) {
      toast({ title: "Amount exceeds selected invoices", description: "Record the excess as a separate customer advance allocation.", variant: "destructive" });
      return;
    }
    let remaining = amountPaise;
    const allocations = partyInvoices.filter((inv) => selectedInvoices.includes(inv.id)).flatMap((inv) => {
      const applied = Math.min(remaining, invoiceOutstanding(inv));
      remaining -= applied;
      return applied > 0 ? [{ invoiceId: inv.id, amount: (applied / 100).toFixed(2) }] : [];
    });
    try {
      const result = await postCommand<{ receipt: { number: string; amount: number } }>("/api/v1/receipts", {
        partyId, businessDate: date, amount: (amountPaise / 100).toFixed(2),
        method: method === "upi" ? "UPI" : method === "cash" ? "CASH" : "BANK_TRANSFER",
        providerPaymentId: providerRef.trim() || undefined,
        allocations,
      });
      toast({ title: `Receipt ${result.receipt.number} recorded`, description: `${formatINR(result.receipt.amount)} received` });
      onClose();
    } catch (error) { toast({ title: error instanceof Error ? error.message : "Receipt failed", variant: "destructive" }); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto scroll-slim">
        <DialogHeader>
          <DialogTitle>Record receipt</DialogTitle>
          <DialogDescription>
            Allocation locks the receipt and open items, validates currency and balances, and writes an auditable decision.
          </DialogDescription>
        </DialogHeader>

        <PartyContextStrip party={party} mode="receivable" className="mb-4" />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-xs">Customer</Label>
            <Select value={partyId} onValueChange={(v) => { setPartyId(v); setSelectedInvoices([]); }}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {customers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Amount received (₹)</Label>
            <Input
              type="number"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="h-9 tnum"
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Method</Label>
            <Select value={method} onValueChange={(v) => setMethod(v as typeof method)}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="upi">UPI</SelectItem>
                <SelectItem value="rtgs">RTGS / NEFT</SelectItem>
                <SelectItem value="cheque">Cheque</SelectItem>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="bank">Bank transfer</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Provider reference (optional)</Label>
            <Input
              value={providerRef}
              onChange={(e) => setProviderRef(e.target.value)}
              className="h-9 font-mono text-sm"
              placeholder="e.g. pay_NP7q2xY9 or UTR123456789"
            />
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label className="text-xs">Allocate to invoices</Label>
            <span className="text-xs text-muted-foreground">
              Selected balance: <span className="tnum font-medium">{formatINR(selectedTotal)}</span>
            </span>
          </div>
          {partyInvoices.length === 0 ? (
            <EmptyState icon={Wallet} title="No open invoices" description="This customer has no invoices with an outstanding balance." />
          ) : (
            <div className="max-h-64 space-y-1 overflow-y-auto scroll-slim rounded-md border border-border p-2">
              {partyInvoices.map((inv) => {
                const balance = invoiceOutstanding(inv);
                const checked = selectedInvoices.includes(inv.id);
                return (
                  <label
                    key={inv.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-md border border-border p-2.5 transition-colors ${
                      checked ? "bg-primary/5 border-primary/30" : "hover:bg-muted/50"
                    }`}
                  >
                    <Checkbox checked={checked} onCheckedChange={() => toggleInvoice(inv.id)} />
                    <div className="flex-1">
                      <p className="font-mono text-xs font-medium">{inv.number}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(inv.date)} · {formatINR(inv.total)}</p>
                    </div>
                    <div className="text-right">
                      <p className="tnum text-sm font-medium text-warning">{formatINR(balance)}</p>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">balance</p>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {amountPaise > 0 && selectedInvoices.length > 0 && (
          <div className="rounded-md border border-info/20 bg-info/5 p-3 text-xs text-info">
            {amountPaise > selectedTotal ? (
              <p className="text-destructive">
                Amount exceeds selected invoices by <strong>{formatINR(amountPaise - selectedTotal)}</strong>. Reduce the receipt or record an explicit customer advance.
              </p>
            ) : amountPaise < selectedTotal ? (
              <p>
                Partial allocation: <strong>{formatINR(amountPaise)}</strong> of <strong>{formatINR(selectedTotal)}</strong>. Invoices will be settled oldest-first; remainder stays open.
              </p>
            ) : (
              <p>Exact match — selected invoices will be fully settled.</p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave}>
            <ArrowDownRight className="h-4 w-4" />
            Verify &amp; allocate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordPaymentDialog({ onClose }: { onClose: () => void }) {
  const state = useStore();
  const { toast } = useToast();

  const suppliers = state.parties.filter((p) => p.type === "supplier" || p.type === "both");
  const [partyId, setPartyId] = useState<string>(suppliers[0]?.id ?? "");
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"rtgs" | "upi" | "cheque" | "cash">("rtgs");
  const [selectedBills, setSelectedBills] = useState<string[]>([]);

  const party = state.parties.find((p) => p.id === partyId);

  const partyBills = state.bills
    .filter((b) => b.partyId === partyId && Math.max(0, b.total - b.allocated - (b.returned ?? 0)) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const amountPaise = parsePaise(amount);
  const selectedTotal = state.bills
    .filter((b) => selectedBills.includes(b.id))
    .reduce((s, b) => s + Math.max(0, b.total - b.allocated - (b.returned ?? 0)), 0);

  function toggleBill(id: string) {
    setSelectedBills((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleSave() {
    if (!partyId) {
      toast({ title: "Select a supplier", variant: "destructive" });
      return;
    }
    if (amountPaise <= 0) {
      toast({ title: "Enter a valid amount", variant: "destructive" });
      return;
    }
    if (selectedBills.length === 0) {
      toast({ title: "Select at least one bill", variant: "destructive" });
      return;
    }
    let remaining = amountPaise;
    const items = partyBills.filter((bill) => selectedBills.includes(bill.id)).flatMap((bill) => {
      const applied = Math.min(remaining, Math.max(0, bill.total - bill.allocated - (bill.returned ?? 0)));
      remaining -= applied;
      return applied > 0 ? [{ billId: bill.id, amount: (applied / 100).toFixed(2) }] : [];
    });
    if (remaining > 0) { toast({ title: "Amount exceeds selected bills", variant: "destructive" }); return; }
    try {
      await postCommand("/api/v1/bill-payments", { businessDate: date, method: method === "upi" ? "UPI" : method === "cash" ? "CASH" : "BANK_TRANSFER", items });
      toast({ title: "Supplier payment recorded", description: `${formatINR(amountPaise)} paid to ${state.parties.find((x) => x.id === partyId)?.name}` });
      onClose();
    } catch (error) { toast({ title: error instanceof Error ? error.message : "Payment failed", variant: "destructive" }); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto scroll-slim">
        <DialogHeader>
          <DialogTitle>Pay supplier</DialogTitle>
          <DialogDescription>
            R1 records bank/provider-confirmed execution. R2 will add API execution with maker/approver and beneficiary verification.
          </DialogDescription>
        </DialogHeader>

        <PartyContextStrip party={party} mode="payable" className="mb-4" />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="text-xs">Supplier</Label>
            <Select value={partyId} onValueChange={(v) => { setPartyId(v); setSelectedBills([]); }}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {suppliers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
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
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="h-9 tnum"
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Method</Label>
            <Select value={method} onValueChange={(v) => setMethod(v as typeof method)}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="rtgs">RTGS / NEFT</SelectItem>
                <SelectItem value="upi">UPI</SelectItem>
                <SelectItem value="cheque">Cheque</SelectItem>
                <SelectItem value="cash">Cash</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label className="text-xs">Allocate to bills</Label>
            <span className="text-xs text-muted-foreground">
              Selected: <span className="tnum font-medium">{formatINR(selectedTotal)}</span>
            </span>
          </div>
          {partyBills.length === 0 ? (
            <EmptyState icon={Clock} title="No open bills" description="This supplier has no bills with an outstanding balance." />
          ) : (
            <div className="max-h-64 space-y-1 overflow-y-auto scroll-slim rounded-md border border-border p-2">
              {partyBills.map((b) => {
                const balance = Math.max(0, b.total - b.allocated - (b.returned ?? 0));
                const checked = selectedBills.includes(b.id);
                return (
                  <label
                    key={b.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-md border border-border p-2.5 transition-colors ${
                      checked ? "bg-primary/5 border-primary/30" : "hover:bg-muted/50"
                    }`}
                  >
                    <Checkbox checked={checked} onCheckedChange={() => toggleBill(b.id)} />
                    <div className="flex-1">
                      <p className="font-mono text-xs font-medium">{b.number}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(b.date)} · {formatINR(b.total)}</p>
                    </div>
                    <div className="text-right">
                      <p className="tnum text-sm font-medium text-destructive">{formatINR(balance)}</p>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">balance</p>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave}>
            <ArrowUpRight className="h-4 w-4" />
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
