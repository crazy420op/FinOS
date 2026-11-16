"use client";

import { useMemo } from "react";
import { Info } from "lucide-react";
import { useStore } from "@/lib/store";
import { addDays, formatDate, formatINR, todayISO } from "@/lib/money";
import type { Party } from "@/lib/types";

/**
 * Deterministic party context above an entry form.
 *
 * This is deliberately not a model surface. It reads the already-authorised
 * client workspace, never pre-fills a field, never steals focus and never
 * writes. It exists so a merchant sees overdue and credit terms at the moment
 * of entry, not only in a report after the fact.
 */
export function PartyContextStrip({
  party,
  mode = "receivable",
  className = "",
}: {
  party?: Party | null;
  mode?: "receivable" | "payable";
  className?: string;
}) {
  const invoices = useStore((state) => state.invoices);
  const bills = useStore((state) => state.bills);
  const today = todayISO();

  const context = useMemo(() => {
    if (!party) return null;

    if (mode === "receivable") {
      const open = invoices.filter(
        (invoice) =>
          invoice.partyId === party.id &&
          invoice.status === "posted" &&
          Math.max(0, invoice.total - invoice.allocated - (invoice.credited ?? 0)) > 0,
      );
      const overdue = open.filter(
        (invoice) => (invoice.dueDate ?? addDays(invoice.date, party.creditDays)) < today,
      );
      const overdueAmount = overdue.reduce(
        (sum, invoice) => sum + Math.max(0, invoice.total - invoice.allocated - (invoice.credited ?? 0)),
        0,
      );
      const openAmount = open.reduce(
        (sum, invoice) => sum + Math.max(0, invoice.total - invoice.allocated - (invoice.credited ?? 0)),
        0,
      );

      const last = [...invoices]
        .filter((invoice) => invoice.partyId === party.id && invoice.status === "posted")
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0];
      return {
        openCount: open.length,
        overdueCount: overdue.length,
        openAmount,
        overdueAmount,
        lastDate: last?.date,
        docLabel: "invoice",
      };
    }

    const open = bills.filter(
      (bill) =>
        bill.partyId === party.id &&
        bill.status === "posted" &&
        Math.max(0, bill.total - bill.allocated - (bill.returned ?? 0)) > 0,
    );
    const overdue = open.filter(
      (bill) => addDays(bill.date, party.creditDays) < today,
    );
    const overdueAmount = overdue.reduce(
      (sum, bill) => sum + Math.max(0, bill.total - bill.allocated - (bill.returned ?? 0)),
      0,
    );
    const openAmount = open.reduce(
      (sum, bill) => sum + Math.max(0, bill.total - bill.allocated - (bill.returned ?? 0)),
      0,
    );
    const last = [...bills]
      .filter((bill) => bill.partyId === party.id && bill.status === "posted")
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0];

    return {
      openCount: open.length,
      overdueCount: overdue.length,
      openAmount,
      overdueAmount,
      lastDate: last?.date,
      docLabel: "bill",
    };
  }, [party, mode, invoices, bills, today]);

  if (!party || !context) return null;

  const summary = context.overdueCount > 0
    ? `Overdue ${formatINR(context.overdueAmount)} · Credit ${party.creditDays} days`
    : `No overdue ${context.docLabel}s · Credit ${party.creditDays} days`;

  return (
    <details
      className={`group rounded-md border bg-muted/20 px-3 py-2 text-xs ${className}`}
      data-assistant-context="deterministic"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium text-foreground">Party context</span>
        <span aria-hidden="true">·</span>
        <span className={context.overdueCount > 0 ? "text-destructive" : ""}>{summary}</span>
      </summary>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Overdue</dt>
          <dd className="font-medium tabular-nums">
            {formatINR(context.overdueAmount)} ({context.overdueCount})
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Open</dt>
          <dd className="font-medium tabular-nums">
            {formatINR(context.openAmount)} ({context.openCount})
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Credit days</dt>
          <dd className="font-medium tabular-nums">{party.creditDays}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Last {context.docLabel}</dt>
          <dd className="font-medium tabular-nums">
            {context.lastDate ? formatDate(context.lastDate) : "None"}
          </dd>
        </div>
      </dl>
      <p className="mt-1 text-[10px] text-muted-foreground">
        Read-only. This does not fill or change any field.
      </p>
    </details>
  );
}
