"use client";

import { useCallback, useEffect, useState } from "react";
import { SectionCard } from "@/components/fui";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useStore } from "@/lib/store";
import { BankReconciliation } from "@/components/modules/BankReconciliation";
import { OpeningBalancesImport } from "@/components/modules/OpeningBalancesImport";
import { DataPagination, useDataPagination } from "@/components/ui/data-pagination";

interface AuditRow { id: string; at: string; actorId?: string; action: string; targetType: string; targetId: string; reason?: string }
interface Period { periodKey: string; status: string }

async function readApi<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? `Request failed (${response.status})`);
  return body.data as T;
}
function csrfToken(): string { return document.cookie.split("; ").find((part) => part.startsWith("finos_csrf="))?.slice(11) ?? ""; }

export function Operations() {
  const business = useStore((state) => state.business);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodReason, setPeriodReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [auditRows, periodRows] = await Promise.all([readApi<AuditRow[]>("/api/v1/audit"), readApi<Period[]>("/api/v1/periods")]);
      setAudit(auditRows.slice().reverse());
      setPeriods(periodRows);
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to load operations"); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  // Pagination limits the rendered rows only; totals in the card descriptions
  // always reflect the full server lists.
  const auditPagination = useDataPagination(audit, audit.length);
  const periodsPagination = useDataPagination(periods, periods.length);
  const changePeriod = async (period: Period, action: "close" | "reopen") => {
    setBusy(true);
    try {
      if (!periodReason.trim()) throw new Error("Enter a reason for the period change");
      const response = await fetch(`/api/v1/periods/${period.periodKey}/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrfToken() }, body: JSON.stringify({ reason: periodReason }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? `Period ${action} failed`);
      await refresh(); setPeriodReason(""); setMessage(`Period ${period.periodKey} ${action} complete`);
    } catch (error) { setMessage(error instanceof Error ? error.message : `Period ${action} failed`); }
    finally { setBusy(false); }
  };
  return <div className="space-y-4">
    <div><h1 className="text-xl font-semibold">Operations</h1><p className="text-sm text-muted-foreground">Banking, audit events, and accounting periods for {business.name}.</p></div>
    {message && <p role="status" className="text-sm">{message}</p>}
    <BankReconciliation />
    <OpeningBalancesImport />
    <SectionCard title="Audit log" description={`${audit.length} recorded events`}>
      {audit.length > 0 ? (
        <>
          <div className="max-h-96 space-y-2 overflow-y-auto">{auditPagination.visible.map((row) => <div key={row.id} className="border-b py-2 text-sm"><span className="font-medium">{row.action}</span> · {row.targetType} {row.targetId}<div className="text-xs text-muted-foreground">{row.at} · actor {row.actorId ?? "system"}{row.reason ? ` · ${row.reason}` : ""}</div></div>)}</div>
          <DataPagination
            page={auditPagination.page}
            pageSize={auditPagination.pageSize}
            total={auditPagination.total}
            onPageChange={auditPagination.setPage}
            onPageSizeChange={auditPagination.setPageSize}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No audit events are available.</p>
      )}
    </SectionCard>
    <SectionCard title="Accounting periods" description="Close and reopen with a recorded reason">
      <div className="mb-3"><Label htmlFor="period-reason">Reason</Label><Input id="period-reason" value={periodReason} onChange={(event) => setPeriodReason(event.target.value)} /></div>
      <div className="space-y-2">{periodsPagination.visible.map((period) => <div key={period.periodKey} className="flex items-center justify-between gap-2 border-b py-2 text-sm"><span>{period.periodKey} · {period.status}</span><Button size="sm" variant="outline" disabled={busy} onClick={() => void changePeriod(period, period.status === "CLOSED" ? "reopen" : "close")}>{period.status === "CLOSED" ? "Reopen" : "Close"}</Button></div>)}</div>
      {periodsPagination.total > 0 && (
        <DataPagination
          page={periodsPagination.page}
          pageSize={periodsPagination.pageSize}
          total={periodsPagination.total}
          onPageChange={periodsPagination.setPage}
          onPageSizeChange={periodsPagination.setPageSize}
        />
      )}
    </SectionCard>
  </div>;
}
