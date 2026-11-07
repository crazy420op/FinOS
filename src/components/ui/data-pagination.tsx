"use client";

import * as React from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export type DataPaginationProps = {
  /** Zero-based current page. */
  page: number;
  pageSize: number;
  /** Total number of rows in the (server-provided) data set. */
  total: number;
  onPageChange: (page: number) => void;
  /** When provided, renders the page-size selector (10/25/50/100). */
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  className?: string;
};

/**
 * Small pagination footer for long tables: "Showing X–Y of N" + page-size
 * select + Previous/Next. Renders nothing for an empty data set.
 */
export function DataPagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  className,
}: DataPaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : page * pageSize + 1;
  const end = Math.min(total, (page + 1) * pageSize);

  const options = React.useMemo(() => {
    const merged = new Set<number>([...pageSizeOptions, pageSize]);
    return [...merged].sort((a, b) => a - b);
  }, [pageSizeOptions, pageSize]);

  if (total === 0) return null;

  return (
    <div
      className={cn(
        "flex flex-col gap-2 border-t px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <span className="tnum whitespace-nowrap text-xs text-muted-foreground">
          Showing {start}–{end} of {total}
        </span>
        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <label htmlFor="data-pagination-page-size" className="sr-only">
              Rows per page
            </label>
            <select
              id="data-pagination-page-size"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              {options.map((size) => (
                <option key={size} value={size}>
                  {size} / page
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 0}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeftIcon className="h-3.5 w-3.5" />
          Previous
        </Button>
        <span className="tnum whitespace-nowrap px-1 text-xs text-muted-foreground">
          Page {Math.min(page + 1, pageCount)} of {pageCount}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pageCount - 1}
          onClick={() => onPageChange(page + 1)}
        >
          Next
          <ChevronRightIcon className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export type DataPaginationState<T> = {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
  /** The rows on the current page — slice of the display only. */
  visible: T[];
};

/**
 * Controlled pagination state + visible-rows slice for client-side paging of a
 * rendered table. Totals/summaries over `rows` themselves are unaffected:
 * callers keep computing them from the full array.
 */
export function useDataPagination<T>(
  rows: readonly T[],
  resetKey?: string | number,
  defaultPageSize = 25,
): DataPaginationState<T> {
  const [page, setPage] = React.useState(0);
  const [pageSize, setPageSize] = React.useState(defaultPageSize);

  // Reset to the first page whenever the underlying data set / filters change.
  React.useEffect(() => {
    setPage(0);
  }, [resetKey]);

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);

  const visible = React.useMemo(
    () => rows.slice(safePage * pageSize, (safePage + 1) * pageSize),
    [rows, safePage, pageSize],
  );

  const changePageSize = React.useCallback((size: number) => {
    setPageSize(size);
    setPage(0);
  }, []);

  return {
    page: safePage,
    pageCount,
    pageSize,
    total: rows.length,
    setPage,
    setPageSize: changePageSize,
    visible,
  };
}
