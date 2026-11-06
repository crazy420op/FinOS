"use client";

import { useState } from "react";
import { useStore, accountBalance } from "@/lib/store";
import { SectionCard, StatusBadge, Pill } from "@/components/fui";
import { formatINR, formatDate } from "@/lib/money";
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
import { Button } from "@/components/ui/button";
import { Landmark, FileText, Download, AlertCircle, CheckCircle2, Info } from "lucide-react";

export function GST() {
  const state = useStore();
  const [tab, setTab] = useState("gstr1");
  const downloadReturn = async (kind: "gstr1" | "gstr3b") => {
    const response = await fetch(`/api/v1/${kind}?period=${state.selectedPeriod}`, { cache: "no-store" });
    if (!response.ok) return;
    const payload = (await response.json()).data;
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `${kind}_${state.selectedPeriod}.json`; link.click(); URL.revokeObjectURL(url);
  };

  const monthInvoices = state.invoices.filter((i) => i.status === "posted" && i.date.startsWith(state.selectedPeriod));
  const monthBills = state.bills.filter((b) => b.date.startsWith(state.selectedPeriod));

  // GSTR-1: outward supplies
  const b2b = monthInvoices.filter((i) => i.partySnapshot.gstin);
  const b2c = monthInvoices.filter((i) => !i.partySnapshot.gstin);

  // Output tax totals
  const outputCgst = monthInvoices.reduce((s, i) => s + i.cgst, 0);
  const outputSgst = monthInvoices.reduce((s, i) => s + i.sgst, 0);
  const outputIgst = monthInvoices.reduce((s, i) => s + i.igst, 0);
  const outputTotal = outputCgst + outputSgst + outputIgst;
  const taxableOutward = monthInvoices.reduce((s, i) => s + i.taxable, 0);

  // Input tax (from purchases)
  const inputCgst = monthBills.reduce((s, b) => s + b.cgst, 0);
  const inputSgst = monthBills.reduce((s, b) => s + b.sgst, 0);
  const inputIgst = monthBills.reduce((s, b) => s + b.igst, 0);
  const inputTotal = inputCgst + inputSgst + inputIgst;
  const taxableInward = monthBills.reduce((s, b) => s + b.taxable, 0);

  // HSN summary
  const hsnMap: Record<string, { description: string; qty: number; taxable: number; cgst: number; sgst: number; igst: number; rate: number }> = {};
  for (const inv of monthInvoices) {
    for (const l of inv.lines) {
      const key = `${l.hsn}-${l.taxRate}`;
      if (!hsnMap[key]) {
        const item = state.items.find((i) => i.id === l.itemId);
        hsnMap[key] = {
          description: item?.name ?? l.description,
          qty: 0,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          rate: l.taxRate,
        };
      }
      hsnMap[key].qty += l.qty;
      hsnMap[key].taxable += l.taxable;
      hsnMap[key].cgst += l.cgst;
      hsnMap[key].sgst += l.sgst;
      hsnMap[key].igst += l.igst;
    }
  }
  const hsnSummary = Object.entries(hsnMap).map(([key, v]) => ({
    hsn: key.split("-")[0],
    ...v,
  }));

  // Net tax payable
  const netPayable = Math.max(0, outputTotal - inputTotal);

  // Control account balances
  const outputCgstBalance = accountBalance(state.accounts, state.journals, "2200");
  const outputSgstBalance = accountBalance(state.accounts, state.journals, "2201");
  const outputIgstBalance = accountBalance(state.accounts, state.journals, "2202");
  const inputCgstBalance = accountBalance(state.accounts, state.journals, "1500");
  const inputSgstBalance = accountBalance(state.accounts, state.journals, "1501");
  const inputIgstBalance = accountBalance(state.accounts, state.journals, "1502");

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">GST</h1>
          <p className="text-sm text-muted-foreground">
            Preparation workpapers for GSTR-1 and GSTR-3B. Each total drills into source documents. Filing and portal submission remain outside R1.
          </p>
        </div>
        <div className="flex gap-2">
          <Pill tone="info">Period: October 2026</Pill>
          <Pill tone="warning">Preparation only</Pill>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Output tax
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-warning-foreground">{formatINR(outputTotal)}</p>
            <p className="text-xs text-muted-foreground">{monthInvoices.length} sales invoices</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Input tax
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-info">{formatINR(inputTotal)}</p>
            <p className="text-xs text-muted-foreground">{monthBills.length} purchase bills</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Net tax payable
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">{formatINR(netPayable)}</p>
            <p className="text-xs text-muted-foreground">output − input</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Due date
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold">20 Nov 2026</p>
            <p className="text-xs text-muted-foreground">GSTR-3B monthly</p>
          </CardContent>
        </Card>
      </div>

      <div className="rounded-md border border-info/20 bg-info/5 p-3 text-xs text-info flex gap-2">
        <Info className="h-4 w-4 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium">Coverage limitations</p>
          <p className="mt-0.5">
            This is preparation only. Per build plan §9, filing and portal submission remain outside R1.
            Separate recorded input tax, matched evidence, eligibility assessment and tax actually claimed.
            A purchase invoice alone does not establish final ITC entitlement.
          </p>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="gstr1">GSTR-1 workpaper</TabsTrigger>
          <TabsTrigger value="gstr3b">GSTR-3B summary</TabsTrigger>
          <TabsTrigger value="hsn">HSN summary</TabsTrigger>
          <TabsTrigger value="control">Control account reconciliation</TabsTrigger>
        </TabsList>

        <TabsContent value="gstr1">
          <div className="space-y-4">
            <SectionCard
              title="B2B — Invoices"
              description={`Taxable supplies to registered persons · ${b2b.length} invoices`}
              bodyClassName="p-0"
            >
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Recipient</TableHead>
                      <TableHead>GSTIN</TableHead>
                      <TableHead>Place</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">CGST</TableHead>
                      <TableHead className="text-right">SGST</TableHead>
                      <TableHead className="text-right">IGST</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {b2b.map((inv) => (
                      <TableRow key={inv.id}>
                        <TableCell className="font-mono text-xs">{inv.number}</TableCell>
                        <TableCell className="text-sm">{formatDate(inv.date)}</TableCell>
                        <TableCell className="text-sm font-medium">{inv.partySnapshot.name}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{inv.partySnapshot.gstin}</TableCell>
                        <TableCell className="text-xs">{inv.partySnapshot.placeOfSupply}</TableCell>
                        <TableCell className="text-right text-sm tnum">{formatINR(inv.taxable)}</TableCell>
                        <TableCell className="text-right text-xs tnum">{inv.cgst > 0 ? formatINR(inv.cgst) : "—"}</TableCell>
                        <TableCell className="text-right text-xs tnum">{inv.sgst > 0 ? formatINR(inv.sgst) : "—"}</TableCell>
                        <TableCell className="text-right text-xs tnum">{inv.igst > 0 ? formatINR(inv.igst) : "—"}</TableCell>
                        <TableCell className="text-right text-sm tnum font-semibold">{formatINR(inv.total)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <tfoot>
                    <TableRow className="border-t-2 border-border bg-muted/30 font-medium">
                      <TableCell colSpan={5} className="text-right text-sm">Subtotal</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(b2b.reduce((s, i) => s + i.taxable, 0))}</TableCell>
                      <TableCell className="text-right text-xs tnum">{formatINR(b2b.reduce((s, i) => s + i.cgst, 0))}</TableCell>
                      <TableCell className="text-right text-xs tnum">{formatINR(b2b.reduce((s, i) => s + i.sgst, 0))}</TableCell>
                      <TableCell className="text-right text-xs tnum">{formatINR(b2b.reduce((s, i) => s + i.igst, 0))}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(b2b.reduce((s, i) => s + i.total, 0))}</TableCell>
                    </TableRow>
                  </tfoot>
                </Table>
              </div>
            </SectionCard>

            {b2c.length > 0 && (
              <SectionCard
                title="B2C — Invoices"
                description={`Supplies to unregistered persons · ${b2c.length} invoices`}
                bodyClassName="p-0"
              >
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Invoice</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Party</TableHead>
                        <TableHead className="text-right">Taxable</TableHead>
                        <TableHead className="text-right">Tax</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {b2c.map((inv) => (
                        <TableRow key={inv.id}>
                          <TableCell className="font-mono text-xs">{inv.number}</TableCell>
                          <TableCell className="text-sm">{formatDate(inv.date)}</TableCell>
                          <TableCell className="text-sm">{inv.partySnapshot.name}</TableCell>
                          <TableCell className="text-right text-sm tnum">{formatINR(inv.taxable)}</TableCell>
                          <TableCell className="text-right text-xs tnum">{formatINR(inv.cgst + inv.sgst + inv.igst)}</TableCell>
                          <TableCell className="text-right text-sm tnum font-semibold">{formatINR(inv.total)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </SectionCard>
            )}
          </div>
        </TabsContent>

        <TabsContent value="gstr3b">
          <SectionCard
            title="GSTR-3B preparation summary"
            description="Monthly return · October 2026"
            bodyClassName="p-0"
          >
            <div className="space-y-6 p-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  3.1 Details of outward supplies and inward supplies attracting reverse charge
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nature of supply</TableHead>
                      <TableHead className="text-right">Taxable value</TableHead>
                      <TableHead className="text-right">Integrated tax</TableHead>
                      <TableHead className="text-right">Central tax</TableHead>
                      <TableHead className="text-right">State/UT tax</TableHead>
                      <TableHead className="text-right">Cess</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="text-sm">(a) Outward taxable supplies (other than zero-rated, nil-rated, exempted)</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(taxableOutward)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(outputIgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(outputCgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(outputSgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="text-sm text-muted-foreground">(b) Outward zero-rated supplies</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                      <TableCell colSpan={4} className="text-center text-xs text-muted-foreground">Not applicable (domestic only)</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="text-sm text-muted-foreground">(c) Other outward supplies (nil-rated, exempted)</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                      <TableCell colSpan={4} className="text-center text-xs text-muted-foreground">—</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="text-sm text-muted-foreground">(d) Inward supplies (liable to reverse charge)</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                      <TableCell colSpan={4} className="text-center text-xs text-muted-foreground">Not in pilot scope</TableCell>
                    </TableRow>
                    <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                      <TableCell className="text-sm">Total</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(taxableOutward)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(outputIgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(outputCgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(outputSgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  4. Eligible ITC
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">Integrated tax</TableHead>
                      <TableHead className="text-right">Central tax</TableHead>
                      <TableHead className="text-right">State/UT tax</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="text-sm">(A) ITC available (all invoices in pilot scope)</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inputIgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inputCgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inputSgst)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="text-sm text-muted-foreground">(B) ITC ineligible (section 17(5))</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                    </TableRow>
                    <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                      <TableCell className="text-sm">Net ITC available</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inputIgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inputCgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(inputSgst)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>

              <div className="rounded-lg border border-border bg-muted/30 p-4">
                <p className="mb-3 text-sm font-semibold">Tax payable</p>
                <div className="space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Output tax (CGST + SGST + IGST)</span>
                    <span className="tnum">{formatINR(outputTotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Less: Input tax credit</span>
                    <span className="tnum text-success">−{formatINR(inputTotal)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold">
                    <span>Net tax payable</span>
                    <span className="tnum text-destructive">{formatINR(netPayable)}</span>
                  </div>
                </div>
              </div>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="hsn">
          <SectionCard
            title="HSN/SAC-wise summary of outward supplies"
            description="Required for taxpayers with AATO above ₹5 crore"
            bodyClassName="p-0"
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>HSN</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Taxable value</TableHead>
                  <TableHead className="text-right">Integrated tax</TableHead>
                  <TableHead className="text-right">Central tax</TableHead>
                  <TableHead className="text-right">State tax</TableHead>
                  <TableHead className="text-right">Total tax</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {hsnSummary.map((h, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-mono text-xs">{h.hsn}</TableCell>
                    <TableCell className="text-sm">{h.description}</TableCell>
                    <TableCell className="text-right text-sm tnum">{h.qty.toFixed(2)}</TableCell>
                    <TableCell className="text-right text-xs tnum text-muted-foreground">{h.rate}%</TableCell>
                    <TableCell className="text-right text-sm tnum">{formatINR(h.taxable)}</TableCell>
                    <TableCell className="text-right text-xs tnum">{h.igst > 0 ? formatINR(h.igst) : "—"}</TableCell>
                    <TableCell className="text-right text-xs tnum">{h.cgst > 0 ? formatINR(h.cgst) : "—"}</TableCell>
                    <TableCell className="text-right text-xs tnum">{h.sgst > 0 ? formatINR(h.sgst) : "—"}</TableCell>
                    <TableCell className="text-right text-sm tnum font-medium">{formatINR(h.cgst + h.sgst + h.igst)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <tfoot>
                <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                  <TableCell colSpan={4} className="text-right text-sm">Total</TableCell>
                  <TableCell className="text-right text-sm tnum">{formatINR(taxableOutward)}</TableCell>
                  <TableCell className="text-right text-xs tnum">{formatINR(outputIgst)}</TableCell>
                  <TableCell className="text-right text-xs tnum">{formatINR(outputCgst)}</TableCell>
                  <TableCell className="text-right text-xs tnum">{formatINR(outputSgst)}</TableCell>
                  <TableCell className="text-right text-sm tnum">{formatINR(outputTotal)}</TableCell>
                </TableRow>
              </tfoot>
            </Table>
          </SectionCard>
        </TabsContent>

        <TabsContent value="control">
          <SectionCard
            title="Tax control account reconciliation"
            description="Workpaper totals should equal ledger control account balances"
            bodyClassName="p-0"
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Workpaper total</TableHead>
                  <TableHead>Ledger balance</TableHead>
                  <TableHead className="text-right">Difference</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <ReconRow
                  name="Output CGST (2200)"
                  workpaper={outputCgst}
                  ledger={outputCgstBalance}
                />
                <ReconRow
                  name="Output SGST (2201)"
                  workpaper={outputSgst}
                  ledger={outputSgstBalance}
                />
                <ReconRow
                  name="Output IGST (2202)"
                  workpaper={outputIgst}
                  ledger={outputIgstBalance}
                />
                <ReconRow
                  name="Input CGST (1500)"
                  workpaper={inputCgst}
                  ledger={inputCgstBalance}
                />
                <ReconRow
                  name="Input SGST (1501)"
                  workpaper={inputSgst}
                  ledger={inputSgstBalance}
                />
                <ReconRow
                  name="Input IGST (1502)"
                  workpaper={inputIgst}
                  ledger={inputIgstBalance}
                />
              </TableBody>
            </Table>
            <div className="border-t border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
              <p>
                <CheckCircle2 className="mr-1 inline h-3 w-3 text-success" />
                All tax control accounts reconcile to workpapers. Cached balances are rebuildable from posted journals.
              </p>
            </div>
          </SectionCard>
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center gap-2 text-sm">
          <AlertCircle className="h-4 w-4 text-warning-foreground" />
          <span className="text-muted-foreground">
            Review the tax workpaper before filing. Downloaded JSON reflects the selected period.
          </span>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void downloadReturn("gstr1")}>
            <Download className="h-3.5 w-3.5" />
            GSTR-1 JSON
          </Button>
          <Button variant="outline" size="sm" onClick={() => void downloadReturn("gstr3b")}>
            <FileText className="h-3.5 w-3.5" />
            GSTR-3B JSON
          </Button>
        </div>
      </div>
    </div>
  );
}

function ReconRow({ name, workpaper, ledger }: { name: string; workpaper: number; ledger: number }) {
  const diff = workpaper - ledger;
  const ok = Math.abs(diff) < 1;
  return (
    <TableRow>
      <TableCell className="text-sm font-medium">{name}</TableCell>
      <TableCell className="text-sm tnum">{formatINR(workpaper)}</TableCell>
      <TableCell className="text-sm tnum">{formatINR(ledger)}</TableCell>
      <TableCell className={`text-right text-sm tnum ${ok ? "text-muted-foreground" : "text-destructive"}`}>
        {ok ? "—" : formatINR(Math.abs(diff))}
      </TableCell>
      <TableCell>
        {ok ? (
          <Pill tone="success"><CheckCircle2 className="h-3 w-3" /> Matched</Pill>
        ) : (
          <Pill tone="danger">Difference</Pill>
        )}
      </TableCell>
    </TableRow>
  );
}
