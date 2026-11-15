import React from "react";
import { ChevronRight } from "lucide-react";
import { formatINR, formatINRShort } from "@/lib/money";

export const chartTooltipContentStyle: React.CSSProperties = {
  backgroundColor: "var(--card)",
  borderColor: "var(--border)",
  borderWidth: "1px",
  borderStyle: "solid",
  borderRadius: "0.375rem",
  fontSize: "12px",
  lineHeight: 1.45,
  color: "var(--foreground)",
  boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
  padding: "8px 12px",
};

function chartNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Compact axis ticks only. Chart data is in rupees, including paise; formatINRShort takes paise. */
export function formatChartAxisINR(value: number | string): string {
  const num = chartNumber(value);
  if (num === null) return "₹0";
  // Axis ticks may be smaller than one paise; retain useful precision.
  if (num !== 0 && Math.abs(num) < 1) {
    return `${num < 0 ? "-" : ""}₹${Math.abs(num).toLocaleString("en-IN", { maximumSignificantDigits: 3 })}`;
  }
  return formatINRShort(num * 100);
}

/** Full tooltip/table values. Chart data is in rupees, including paise; formatINR takes paise. */
export function formatChartCurrency(
  value: unknown,
  opts?: { sign?: boolean },
): string {
  const num = chartNumber(value) ?? 0;
  return formatINR(Math.round(num * 100), { sign: opts?.sign === true && num > 0 });
}

export function renderMutedLegend(value: string) {
  return <span className="text-xs text-muted-foreground">{value}</span>;
}

interface AccessibleChartTableProps {
  caption: string;
  headers: string[];
  rows: (string | number)[][];
}

/**
 * A compact, keyboard-accessible data alternative to a chart.
 *
 * It is a native <details> disclosure so sighted users can read the exact
 * numbers without a screen reader, while the closed state keeps dense cards
 * quiet. Native <table> semantics (caption, column scope) remain available to
 * assistive technology when it is expanded.
 */
export function AccessibleChartTable({ caption, headers, rows }: AccessibleChartTableProps) {
  if (!rows.length) return null;

  return (
    <details className="group mt-2 overflow-hidden rounded-md border border-border bg-muted/20 text-xs">
      <summary className="flex cursor-pointer select-none items-center gap-1.5 px-2.5 py-2 font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        View data table
      </summary>
      <div className="max-h-64 overflow-auto border-t border-border">
        <table className="w-full border-collapse text-xs">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {headers.map((header, i) => (
                <th
                  key={header}
                  scope="col"
                  className={`sticky top-0 border-b border-border bg-card px-2.5 py-1.5 font-medium text-muted-foreground ${
                    i === 0 ? "text-left" : "text-right"
                  }`}
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="border-b border-border/60 last:border-0">
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className={`whitespace-nowrap px-2.5 py-1.5 ${
                      cIdx === 0 ? "text-left text-foreground/80" : "text-right tnum text-foreground"
                    }`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
