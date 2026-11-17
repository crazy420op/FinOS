"use client";

import { EvidenceCard } from "@/components/ai/EvidenceCard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { SectionCard, Pill } from "@/components/fui";
import { formatINR, formatDate, formatDateTime } from "@/lib/money";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createGstSnapshot,
  fetchGstRegister,
  fetchGstSnapshots,
  fetchGstSummary,
  fetchPeriods,
  fetchPortalReturn,
  gstrDueDate,
  gstRegisterRowKey,
  paiseFromMoney,
  periodLabel,
  periodRange,
  reviewGstSnapshot,
  taxRatePercent,
  type GstPeriod,
  type GstRegister,
  type GstRegisterRow,
  type GstSnapshot,
  type GstSnapshotKind,
  type GstSummary,
  type GstTaxBucket,
} from "@/lib/client/gst";
import { FileText, Download, AlertCircle, CheckCircle2, Info, Camera } from "lucide-react";
import { queueGstSnapshotJob, useSessionPermissions } from "@/lib/client/backgroundJobs";
import { useBackgroundJob } from "@/hooks/useBackgroundJob";
import { BackgroundJobStatus } from "@/components/BackgroundJobStatus";

const SNAPSHOT_KIND_LABEL: Record<GstSnapshotKind, string> = {
  GSTR1: "GSTR-1",
  GSTR3B: "GSTR-3B",
};

const FALLBACK_LIMITATIONS = [
  "Preparation only; filing and portal submission remain outside R1.",
  "Input tax is recorded, not assessed for eligibility or matched to GSTR-2B.",
  "A purchase invoice alone does not establish final input-tax credit entitlement.",
];

interface HsnRow {
  hsn: string;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  rates: number[];
}

interface HsnAccumulator {
  hsn: string;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  rates: Set<number>;
}

function bucketTax(buckets: GstTaxBucket[] | undefined, component: string): number {
  if (!Array.isArray(buckets)) return 0;
  return buckets
    .filter((bucket) => bucket.component === component)
    .reduce((sum, bucket) => sum + paiseFromMoney(bucket.taxAmount), 0);
}

function rowTax(row: GstRegisterRow | undefined, component: string): number {
  if (!row || !Array.isArray(row.taxLines)) return 0;
  return row.taxLines
    .filter((line) => line.component === component)
    .reduce((sum, line) => sum + paiseFromMoney(line.amount), 0);
}

function buildHsnSummary(register: GstRegister | null): HsnRow[] {
  if (!register || !Array.isArray(register.rows)) return [];
  const byHsn = new Map<string, HsnAccumulator>();
  for (const row of register.rows) {
    const key = row.hsn || "—";
    const entry = byHsn.get(key) ?? {
      hsn: key,
      taxable: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      cess: 0,
      rates: new Set<number>(),
    };
    entry.taxable += paiseFromMoney(row.taxableValue);
    entry.cgst += rowTax(row, "CGST");
    entry.sgst += rowTax(row, "SGST");
    entry.igst += rowTax(row, "IGST");
    entry.cess += rowTax(row, "CESS");
    // HSN rates are stated as the combined rate for the line (CGST + SGST or
    // IGST), so sum the component rates instead of listing each component.
    const combinedRate = row.taxLines.reduce(
      (total, line) => total + taxRatePercent(line.rate),
      0,
    );
    if (combinedRate > 0) entry.rates.add(Number(combinedRate.toFixed(2)));
    byHsn.set(key, entry);
  }
  return Array.from(byHsn.values())
    .map((entry): HsnRow => ({
      hsn: entry.hsn,
      taxable: entry.taxable,
      cgst: entry.cgst,
      sgst: entry.sgst,
      igst: entry.igst,
      cess: entry.cess,
      rates: Array.from(entry.rates).sort((a, b) => a - b),
    }))
    .sort((a, b) => a.hsn.localeCompare(b.hsn));
}

export function GST() {
  const selectedPeriod = useStore((state) => state.selectedPeriod);
  const setSelectedPeriod = useStore((state) => state.setPeriod);
  const [tab, setTab] = useState("gstr1");
  const [period, setPeriod] = useState(selectedPeriod);
  const [periods, setPeriods] = useState<GstPeriod[]>([]);
  const [register, setRegister] = useState<GstRegister | null>(null);
  const [summary, setSummary] = useState<GstSummary | null>(null);
  const [snapshots, setSnapshots] = useState<GstSnapshot[]>([]);
  const [snapshotKind, setSnapshotKind] = useState<GstSnapshotKind>("GSTR3B");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const requestId = useRef(0);
  const resolvedPeriods = useRef(false);

  useEffect(() => {
    setPeriod(selectedPeriod);
  }, [selectedPeriod]);

  useEffect(() => {
    let cancelled = false;
    void fetchPeriods()
      .then((rows) => {
        if (!cancelled) setPeriods(rows);
      })
      .catch(() => {
        // Periods are only a selector convenience; the selected/store period is
        // a safe fallback when the list is unavailable or empty.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (resolvedPeriods.current || periods.length === 0) return;
    resolvedPeriods.current = true;
    if (periods.some((entry) => entry.periodKey === period)) return;
    const latest = periods.map((entry) => entry.periodKey).sort((a, b) => b.localeCompare(a))[0];
    if (latest) {
      setPeriod(latest);
      setSelectedPeriod(latest);
    }
  }, [period, periods, setSelectedPeriod]);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const [registerData, summaryData, snapshotData] = await Promise.all([
        fetchGstRegister(period),
        fetchGstSummary(period),
        fetchGstSnapshots(period),
      ]);
      if (id !== requestId.current) return;
      setRegister(registerData);
      setSummary(summaryData);
      setSnapshots(Array.isArray(snapshotData) ? snapshotData : []);
    } catch (cause) {
      if (id !== requestId.current) return;
      setRegister(null);
      setSummary(null);
      setSnapshots([]);
      setError(cause instanceof Error ? cause.message : "Unable to load GST workpapers");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const { hasPermission, loading: permissionsLoading } = useSessionPermissions();
  const canPrepareSnapshot = hasPermission("gst.prepare");

  const handleJobCompleted = useCallback(() => {
    void refresh();
  }, [refresh]);

  const gstJob = useBackgroundJob({
    kind: "GST_SNAPSHOT",
    onCompleted: handleJobCompleted,
  });

  const changePeriod = (next: string) => {
    setPeriod(next);
    setSelectedPeriod(next);
    setError("");
    setNotice("");
  };

  const handleQueueSnapshot = async () => {
    setBusy("create");
    setError("");
    setNotice("");
    try {
      const { from, to } = periodRange(period);
      const res = await queueGstSnapshotJob({
        snapshotKind,
        from,
        to,
      });
      gstJob.startTracking(res.jobId);
      setNotice(
        `${SNAPSHOT_KIND_LABEL[snapshotKind]} preparation queued. Review and filing remain separate steps.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to queue the GST snapshot");
    } finally {
      setBusy(null);
    }
  };

  const handleReviewSnapshot = async (id: string) => {
    if (!canPrepareSnapshot) return;
    setBusy(id);
    setError("");
    setNotice("");
    try {
      const { snapshot } = await reviewGstSnapshot(id);
      const refreshedSnapshots = await fetchGstSnapshots(period);
      setSnapshots(refreshedSnapshots);
      setNotice(
        `Snapshot ${snapshot.id} approved for ${periodLabel(snapshot.periodKey)} by ${snapshot.reviewedBy ?? "the reviewer"}.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to review the GST snapshot");
    } finally {
      setBusy(null);
    }
  };

  const downloadReturn = async (kind: "gstr1" | "gstr3b") => {
    setError("");
    setNotice("");
    try {
      const payload = await fetchPortalReturn(kind, period);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${kind}_${period}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setNotice(`${kind.toUpperCase()} portal JSON exported for ${periodLabel(period)}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Unable to export ${kind.toUpperCase()}`);
    }
  };

  const periodOptions = useMemo(() => {
    const byKey = new Map(periods.map((entry) => [entry.periodKey, entry]));
    if (!byKey.has(period)) {
      byKey.set(period, { periodKey: period, financialYear: "", status: "OPEN" });
    }
    return Array.from(byKey.values()).sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  }, [periods, period]);

  const rows = Array.isArray(register?.rows) ? register.rows : [];
  const b2b = useMemo(
    () => rows.filter((row) => Boolean(row.partyGstin)),
    [rows],
  );
  const b2c = useMemo(
    () => rows.filter((row) => !row.partyGstin),
    [rows],
  );
  const salesDocumentCount = new Set(
    rows.map((row) => `${row.documentType}:${row.documentId}`),
  ).size;
  const b2bDocumentCount = new Set(
    b2b.map((row) => `${row.documentType}:${row.documentId}`),
  ).size;
  const b2cDocumentCount = new Set(
    b2c.map((row) => `${row.documentType}:${row.documentId}`),
  ).size;
  const hsnSummary = useMemo(() => buildHsnSummary(register), [register]);

  // Authoritative GST figures come from the GstSummary endpoint. Bucket
  // component splits are server buckets; the client only groups them for the
  // existing return-table layout.
  const outputCgst = summary ? bucketTax(summary.outwardBuckets, "CGST") : 0;
  const outputSgst = summary ? bucketTax(summary.outwardBuckets, "SGST") : 0;
  const outputIgst = summary ? bucketTax(summary.outwardBuckets, "IGST") : 0;
  const outputCess = summary ? bucketTax(summary.outwardBuckets, "CESS") : 0;
  const outputTotal = summary ? paiseFromMoney(summary.outwardTax) : 0;
  const taxableOutward = summary ? paiseFromMoney(summary.outwardTaxableValue) : 0;

  const inputCgst = summary ? bucketTax(summary.inputBuckets, "CGST") : 0;
  const inputSgst = summary ? bucketTax(summary.inputBuckets, "SGST") : 0;
  const inputIgst = summary ? bucketTax(summary.inputBuckets, "IGST") : 0;
  const inputTotal = summary ? paiseFromMoney(summary.inputTax) : 0;
  const taxableInward = summary ? paiseFromMoney(summary.inputTaxableValue) : 0;

  const netPayable = summary ? paiseFromMoney(summary.netTaxPayable) : 0;

  const registerTaxable = register ? paiseFromMoney(register.taxableValue) : 0;
  const registerTax = register ? paiseFromMoney(register.taxAmount) : 0;
  const registerCgst = register ? bucketTax(register.buckets, "CGST") : 0;
  const registerSgst = register ? bucketTax(register.buckets, "SGST") : 0;
  const registerIgst = register ? bucketTax(register.buckets, "IGST") : 0;

  const b2bTaxable = b2b.reduce((sum, row) => sum + paiseFromMoney(row.taxableValue), 0);
  const b2bCgst = b2b.reduce((sum, row) => sum + rowTax(row, "CGST"), 0);
  const b2bSgst = b2b.reduce((sum, row) => sum + rowTax(row, "SGST"), 0);
  const b2bIgst = b2b.reduce((sum, row) => sum + rowTax(row, "IGST"), 0);
  const b2bTotal = b2b.reduce((sum, row) => sum + paiseFromMoney(row.documentTotal), 0);

  const reconciliation = summary?.reconciliation;
  const outputWorkpaper = reconciliation ? paiseFromMoney(reconciliation.outputTaxWorkpaper) : 0;
  const outputLedger = reconciliation ? paiseFromMoney(reconciliation.outputTaxLedger) : 0;
  const outputVariance = reconciliation ? paiseFromMoney(reconciliation.outputVariance) : 0;
  const inputWorkpaper = reconciliation ? paiseFromMoney(reconciliation.inputTaxWorkpaper) : 0;
  const inputLedger = reconciliation ? paiseFromMoney(reconciliation.inputTaxLedger) : 0;
  const inputVariance = reconciliation ? paiseFromMoney(reconciliation.inputVariance) : 0;

  return (
    <div className="space-y-4">
      <EvidenceCard module="gst" />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">GST</h1>
          <p className="text-sm text-muted-foreground">
            Preparation workpapers for GSTR-1 and GSTR-3B. Each total drills into source documents. Filing and portal submission remain outside R1.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={period} onValueChange={changePeriod}>
            <SelectTrigger className="h-8 w-[190px] text-xs" aria-label="GST period">
              <SelectValue placeholder="Select period" />
            </SelectTrigger>
            <SelectContent>
              {periodOptions.map((entry) => (
                <SelectItem key={entry.periodKey} value={entry.periodKey}>
                  {periodLabel(entry.periodKey)}
                  {entry.status === "CLOSED" ? " · Closed" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Pill tone="warning">Preparation only</Pill>
          {loading && <Pill tone="info">Refreshing…</Pill>}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/20 bg-destructive/5 p-3 text-xs text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md border border-success/20 bg-success/5 p-3 text-xs text-success">
          {notice}
        </p>
      )}

      {gstJob.jobId && (
        <BackgroundJobStatus
          job={gstJob.job}
          jobId={gstJob.jobId}
          isPolling={gstJob.isPolling}
          timedOut={gstJob.timedOut}
          error={gstJob.error}
          onRefresh={() => void gstJob.manualRefresh()}
          onDismiss={gstJob.dismiss}
        />
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Output tax
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-warning">{summary ? formatINR(outputTotal) : "—"}</p>
            <p className="text-xs text-muted-foreground">{register ? `${salesDocumentCount} sales documents` : "Loading register…"}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Input tax
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-info">{summary ? formatINR(inputTotal) : "—"}</p>
            <p className="text-xs text-muted-foreground">{summary ? `${formatINR(taxableInward)} taxable inward` : "Loading summary…"}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Net tax payable
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-2xl font-semibold tnum text-destructive">{summary ? formatINR(netPayable) : "—"}</p>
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
            <p className="text-2xl font-semibold">{gstrDueDate(period)}</p>
            <p className="text-xs text-muted-foreground">GSTR-3B monthly</p>
          </CardContent>
        </Card>
      </div>

      <div className="rounded-md border border-info/20 bg-info/5 p-3 text-xs text-info flex gap-2">
        <Info className="h-4 w-4 shrink-0 mt-0.5" />
        <div>
          <p className="font-medium">Coverage limitations</p>
          <div className="mt-0.5 space-y-1">
            {(summary?.limitations ?? FALLBACK_LIMITATIONS).map((limitation) => (
              <p key={limitation}>{limitation}</p>
            ))}
          </div>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="gstr1">GSTR-1 workpaper</TabsTrigger>
          <TabsTrigger value="gstr3b">GSTR-3B summary</TabsTrigger>
          <TabsTrigger value="hsn">HSN summary</TabsTrigger>
          <TabsTrigger value="control">Control account reconciliation</TabsTrigger>
          <TabsTrigger value="snapshots">Snapshots</TabsTrigger>
        </TabsList>

        <TabsContent value="gstr1">
          <div className="space-y-4">
            <SectionCard
              title="B2B — Invoices"
              description={`Taxable supplies to registered persons · ${b2bDocumentCount} documents · ${b2b.length} HSN rows`}
              bodyClassName="p-0"
            >
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>HSN</TableHead>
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
                    {b2b.map((row) => {
                      const cgst = rowTax(row, "CGST");
                      const sgst = rowTax(row, "SGST");
                      const igst = rowTax(row, "IGST");
                      return (
                        <TableRow key={gstRegisterRowKey(row)}>
                          <TableCell className="font-mono text-xs">
                            {row.documentNumber ?? row.documentId.slice(0, 12)}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{row.hsn}</TableCell>
                          <TableCell className="text-sm">{formatDate(row.documentDate)}</TableCell>
                          <TableCell className="text-sm font-medium">{row.partyName ?? "—"}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{row.partyGstin ?? "—"}</TableCell>
                          <TableCell className="text-xs">{row.placeOfSupplyState}</TableCell>
                          <TableCell className="text-right text-sm tnum">{formatINR(paiseFromMoney(row.taxableValue))}</TableCell>
                          <TableCell className="text-right text-xs tnum">{cgst > 0 ? formatINR(cgst) : "—"}</TableCell>
                          <TableCell className="text-right text-xs tnum">{sgst > 0 ? formatINR(sgst) : "—"}</TableCell>
                          <TableCell className="text-right text-xs tnum">{igst > 0 ? formatINR(igst) : "—"}</TableCell>
                          <TableCell className="text-right text-sm tnum font-semibold">{formatINR(paiseFromMoney(row.documentTotal))}</TableCell>
                        </TableRow>
                      );
                    })}
                    {b2b.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={11} className="py-8 text-center text-sm text-muted-foreground">
                          No B2B outward supplies for {periodLabel(period)}.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                  <tfoot>
                    <TableRow className="border-t-2 border-border bg-muted/30 font-medium">
                      <TableCell colSpan={6} className="text-right text-sm">Subtotal</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(b2bTaxable)}</TableCell>
                      <TableCell className="text-right text-xs tnum">{formatINR(b2bCgst)}</TableCell>
                      <TableCell className="text-right text-xs tnum">{formatINR(b2bSgst)}</TableCell>
                      <TableCell className="text-right text-xs tnum">{formatINR(b2bIgst)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(b2bTotal)}</TableCell>
                    </TableRow>
                  </tfoot>
                </Table>
              </div>
            </SectionCard>

            {b2c.length > 0 && (
              <SectionCard
                title="B2C — Invoices"
                description={`Supplies to unregistered persons · ${b2cDocumentCount} documents · ${b2c.length} HSN rows`}
                bodyClassName="p-0"
              >
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Invoice</TableHead>
                        <TableHead>HSN</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Party</TableHead>
                        <TableHead className="text-right">Taxable</TableHead>
                        <TableHead className="text-right">Tax</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {b2c.map((row) => (
                        <TableRow key={gstRegisterRowKey(row)}>
                          <TableCell className="font-mono text-xs">
                            {row.documentNumber ?? row.documentId.slice(0, 12)}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{row.hsn}</TableCell>
                          <TableCell className="text-sm">{formatDate(row.documentDate)}</TableCell>
                          <TableCell className="text-sm">{row.partyName ?? "—"}</TableCell>
                          <TableCell className="text-right text-sm tnum">{formatINR(paiseFromMoney(row.taxableValue))}</TableCell>
                          <TableCell className="text-right text-xs tnum">{formatINR(paiseFromMoney(row.taxAmount))}</TableCell>
                          <TableCell className="text-right text-sm tnum font-semibold">{formatINR(paiseFromMoney(row.documentTotal))}</TableCell>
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
            description={`Monthly return · ${periodLabel(period)}`}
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
                      <TableCell className="text-right text-sm tnum">{outputCess > 0 ? formatINR(outputCess) : "—"}</TableCell>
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
                      <TableCell className="text-right text-sm tnum">{outputCess > 0 ? formatINR(outputCess) : "—"}</TableCell>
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
            <div className="overflow-x-auto">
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
                  {hsnSummary.map((entry) => (
                    <TableRow key={entry.hsn}>
                      <TableCell className="font-mono text-xs">{entry.hsn}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-sm tnum text-muted-foreground">—</TableCell>
                      <TableCell className="text-right text-xs tnum text-muted-foreground">
                        {entry.rates.length > 0 ? entry.rates.map((rate) => `${rate}%`).join(", ") : "—"}
                      </TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(entry.taxable)}</TableCell>
                      <TableCell className="text-right text-xs tnum">{entry.igst > 0 ? formatINR(entry.igst) : "—"}</TableCell>
                      <TableCell className="text-right text-xs tnum">{entry.cgst > 0 ? formatINR(entry.cgst) : "—"}</TableCell>
                      <TableCell className="text-right text-xs tnum">{entry.sgst > 0 ? formatINR(entry.sgst) : "—"}</TableCell>
                      <TableCell className="text-right text-sm tnum font-medium">{formatINR(entry.cgst + entry.sgst + entry.igst + entry.cess)}</TableCell>
                    </TableRow>
                  ))}
                  {hsnSummary.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                        No HSN lines for {periodLabel(period)}.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
                <tfoot>
                  <TableRow className="border-t-2 border-border bg-muted/30 font-semibold">
                    <TableCell colSpan={4} className="text-right text-sm">Total</TableCell>
                    <TableCell className="text-right text-sm tnum">{formatINR(registerTaxable)}</TableCell>
                    <TableCell className="text-right text-xs tnum">{formatINR(registerIgst)}</TableCell>
                    <TableCell className="text-right text-xs tnum">{formatINR(registerCgst)}</TableCell>
                    <TableCell className="text-right text-xs tnum">{formatINR(registerSgst)}</TableCell>
                    <TableCell className="text-right text-sm tnum">{formatINR(registerTax)}</TableCell>
                  </TableRow>
                </tfoot>
              </Table>
            </div>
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
                  name="Output GST (2300)"
                  workpaper={outputWorkpaper}
                  ledger={outputLedger}
                  variance={outputVariance}
                  ready={Boolean(reconciliation)}
                />
                <ReconRow
                  name="Input GST (1500)"
                  workpaper={inputWorkpaper}
                  ledger={inputLedger}
                  variance={inputVariance}
                  ready={Boolean(reconciliation)}
                />
              </TableBody>
            </Table>
            <div className="border-t border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
              {reconciliation?.balanced ? (
                <p>
                  <CheckCircle2 className="mr-1 inline h-3 w-3 text-success" />
                  All tax control accounts reconcile to workpapers. Cached balances are rebuildable from posted journals.
                </p>
              ) : (
                <p className={reconciliation ? "text-warning" : undefined}>
                  <AlertCircle className="mr-1 inline h-3 w-3" />
                  {reconciliation
                    ? "A control account differs from the workpaper. Investigate the variance before filing."
                    : "Reconciliation loads with the GSTR-3B summary for the selected period."}
                </p>
              )}
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="snapshots">
          <SectionCard
            title="Preparation snapshots"
            description="Immutable month-end preparation records with review state"
            bodyClassName="p-0"
            right={
              <div className="flex items-center gap-2">
                <Select
                  value={snapshotKind}
                  onValueChange={(value) => setSnapshotKind(value as GstSnapshotKind)}
                  disabled={busy !== null}
                >
                  <SelectTrigger className="h-8 w-[130px] text-xs" aria-label="Snapshot kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="GSTR3B">GSTR-3B</SelectItem>
                    <SelectItem value="GSTR1">GSTR-1</SelectItem>
                  </SelectContent>
                </Select>
                {permissionsLoading ? (
                  <span className="text-xs text-muted-foreground self-center">Checking role…</span>
                ) : canPrepareSnapshot ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy !== null || gstJob.isPolling}
                    onClick={() => void handleQueueSnapshot()}
                  >
                    <Camera className="h-3.5 w-3.5" />
                    {busy === "create" ? "Queuing…" : "Queue snapshot"}
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground self-center italic">
                    An owner or accountant can prepare GST workpapers.
                  </span>
                )}
              </div>
            }
          >
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Snapshot</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead>Generated</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Taxable value</TableHead>
                    <TableHead className="text-right">Tax</TableHead>
                    <TableHead className="text-right">Net payable</TableHead>
                    <TableHead>Reviewed by</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(Array.isArray(snapshots) ? snapshots : []).map((snapshot) => {
                    const prepared = snapshot.status === "PREPARED";
                    return (
                      <TableRow key={snapshot.id}>
                        <TableCell className="font-mono text-xs">{snapshot.id}</TableCell>
                        <TableCell>
                          <Pill tone={snapshot.kind === "GSTR1" ? "info" : "neutral"}>
                            {SNAPSHOT_KIND_LABEL[snapshot.kind]}
                          </Pill>
                        </TableCell>
                        <TableCell className="text-sm">{periodLabel(snapshot.periodKey)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{formatDateTime(snapshot.generatedAt)}</TableCell>
                        <TableCell>
                          {prepared ? (
                            <Pill tone="warning">Prepared</Pill>
                          ) : (
                            <Pill tone="success"><CheckCircle2 className="h-3 w-3" /> Reviewed</Pill>
                          )}
                        </TableCell>
                        <TableCell className="text-right text-sm tnum">{formatINR(paiseFromMoney(snapshot.taxableValue))}</TableCell>
                        <TableCell className="text-right text-sm tnum">{formatINR(paiseFromMoney(snapshot.taxAmount))}</TableCell>
                        <TableCell className="text-right text-sm tnum">{formatINR(paiseFromMoney(snapshot.netTaxPayable))}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {snapshot.status === "REVIEWED" ? snapshot.reviewedBy ?? "—" : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          {prepared && canPrepareSnapshot ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy !== null}
                              onClick={() => void handleReviewSnapshot(snapshot.id)}
                            >
                              {busy === snapshot.id ? "Reviewing…" : "Review"}
                            </Button>
                          ) : prepared ? (
                            <span className="text-xs text-muted-foreground">
                              An owner or accountant can review GST workpapers.
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {snapshot.reviewedAt ? formatDateTime(snapshot.reviewedAt) : "—"}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {snapshots.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={10} className="py-8 text-center text-sm text-muted-foreground">
                        No snapshots yet. Create one after reviewing the workpaper for {periodLabel(period)}.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </SectionCard>
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center gap-2 text-sm">
          <AlertCircle className="h-4 w-4 text-warning" />
          <span className="text-muted-foreground">
            Review the tax workpaper before filing. Downloaded JSON reflects the selected period ({periodLabel(period)}).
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

function ReconRow({ name, workpaper, ledger, variance, ready }: { name: string; workpaper: number; ledger: number; variance: number; ready: boolean }) {
  const ok = ready && Math.abs(variance) < 1;
  return (
    <TableRow>
      <TableCell className="text-sm font-medium">{name}</TableCell>
      <TableCell className="text-sm tnum">{ready ? formatINR(workpaper) : "—"}</TableCell>
      <TableCell className="text-sm tnum">{ready ? formatINR(ledger) : "—"}</TableCell>
      <TableCell className={`text-right text-sm tnum ${!ready || ok ? "text-muted-foreground" : "text-destructive"}`}>
        {!ready || ok ? "—" : formatINR(Math.abs(variance))}
      </TableCell>
      <TableCell>
        {!ready ? (
          <Pill tone="neutral">Pending</Pill>
        ) : ok ? (
          <Pill tone="success"><CheckCircle2 className="h-3 w-3" /> Matched</Pill>
        ) : (
          <Pill tone="danger">Difference</Pill>
        )}
      </TableCell>
    </TableRow>
  );
}
