"use client";

import { EvidenceCard } from "@/components/ai/EvidenceCard";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { SectionCard, StatusBadge, EmptyState, Pill } from "@/components/fui";
import { formatINR, formatDate, formatQty } from "@/lib/money";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Package, Search, AlertTriangle, ArrowUp, ArrowDown } from "lucide-react";
import { InventoryManagement } from "./InventoryManagement";

export function Inventory() {
  const state = useStore();
  const [search, setSearch] = useState("");
  const [viewItem, setViewItem] = useState<string | null>(null);
  const lowStockOnly = state.copilotFilter?.kind === "items" && state.copilotFilter.lowStockOnly;

  // Compute current stock from movements (running qty + value)
  const items = useMemo(() => {
    const movementsByItem = new Map<string, typeof state.stockMovements>();
    for (const movement of state.stockMovements) {
      const movements = movementsByItem.get(movement.itemId);
      if (movements) movements.push(movement);
      else movementsByItem.set(movement.itemId, [movement]);
    }
    return state.items.map((item) => {
      const movements = movementsByItem.get(item.id) ?? [];
      const last = movements[movements.length - 1];
      const qty = last?.runningQty ?? 0;
      const value = last?.runningValue ?? 0;
      const avgCost = qty > 0 ? Math.round(value / qty) : 0;
      const saleValue = qty * item.salePrice;
      const potentialProfit = saleValue - value;
      const lowStock = qty <= item.reorderLevel;
      return { ...item, qty, value, avgCost, saleValue, potentialProfit, lowStock, movements };
    });
  }, [state.items, state.stockMovements]);

  const filtered = items.filter((i) => {
    if (lowStockOnly && !i.lowStock) return false;
    if (!search) return true;
    const s = search.toLowerCase();
    return i.name.toLowerCase().includes(s) || i.sku.toLowerCase().includes(s);
  });

  const totalStockValue = items.reduce((s, i) => s + i.value, 0);
  const totalSaleValue = items.reduce((s, i) => s + i.saleValue, 0);
  const lowStockCount = items.filter((i) => i.lowStock).length;

  return (
    <div className="space-y-4">
      <EvidenceCard module="inventory" />

      <div>
        <h1 className="text-xl font-semibold tracking-tight">Inventory</h1>
        <p className="text-sm text-muted-foreground">
          Multi-godown stock with batch tracking, FEFO allocation, reservations, and value-preserving transfers.
        </p>
        {lowStockOnly && <Button variant="link" className="h-auto px-0 text-xs" onClick={() => state.setCopilotFilter(undefined)}>Showing low-stock items · Clear AI filter</Button>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Stock at cost</p>
          <p className="mt-1 text-2xl font-semibold tnum">{formatINR(totalStockValue)}</p>
          <p className="text-xs text-muted-foreground">{items.length} items · moving avg</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Stock at sale price</p>
          <p className="mt-1 text-2xl font-semibold tnum text-info">{formatINR(totalSaleValue)}</p>
          <p className="text-xs text-muted-foreground">Potential revenue</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Low stock alerts</p>
          <p className="mt-1 text-2xl font-semibold tnum text-warning">{lowStockCount}</p>
          <p className="text-xs text-muted-foreground">at or below reorder level</p>
        </div>
      </div>

      <Tabs defaultValue="valuation">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="valuation">Stock valuation</TabsTrigger>
          <TabsTrigger value="movements">Stock movements</TabsTrigger>
          <TabsTrigger value="manage">Godowns, batches & transfers</TabsTrigger>
        </TabsList>

        <TabsContent value="manage"><InventoryManagement /></TabsContent>
        <TabsContent value="valuation">
          <SectionCard
            title="Stock valuation"
            description="Per item: quantity on hand, moving avg cost, value at cost and sale price"
            right={
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search items…"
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
                    <TableHead>SKU</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>HSN</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Avg cost</TableHead>
                    <TableHead className="text-right">Value (cost)</TableHead>
                    <TableHead className="text-right">Sale price</TableHead>
                    <TableHead className="text-right">Value (sale)</TableHead>
                    <TableHead className="text-right">Potential GP</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((i) => (
                    <TableRow
                      key={i.id}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setViewItem(i.id)}
                    >
                      <TableCell className="font-mono text-xs">{i.sku}</TableCell>
                      <TableCell className="text-sm font-medium">{i.name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{i.hsn}</TableCell>
                      <TableCell className="text-right text-sm tnum">
                        {formatQty(i.qty)} <span className="text-muted-foreground">{i.unit}</span>
                      </TableCell>
                      <TableCell className="text-right text-xs tnum text-muted-foreground">{formatINR(i.avgCost)}</TableCell>
                      <TableCell className="text-right text-sm tnum font-medium">{formatINR(i.value)}</TableCell>
                      <TableCell className="text-right text-xs tnum text-muted-foreground">{formatINR(i.salePrice)}</TableCell>
                      <TableCell className="text-right text-sm tnum">{formatINR(i.saleValue)}</TableCell>
                      <TableCell className="text-right text-xs tnum text-success">
                        {formatINR(i.potentialProfit)}
                      </TableCell>
                      <TableCell>
                        {i.lowStock ? (
                          <Pill tone="warning">
                            <AlertTriangle className="h-3 w-3" /> Low
                          </Pill>
                        ) : (
                          <Pill tone="success">In stock</Pill>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <tfoot>
                  <TableRow className="border-t-2 border-border bg-muted/30 font-medium">
                    <TableCell colSpan={5} className="text-right text-sm">Total</TableCell>
                    <TableCell className="text-right text-sm tnum">{formatINR(totalStockValue)}</TableCell>
                    <TableCell />
                    <TableCell className="text-right text-sm tnum">{formatINR(totalSaleValue)}</TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                </tfoot>
              </Table>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="movements">
          <SectionCard
            title="Stock movements"
            description="Every inventory change is a posted movement with a source. Cost is recomputed per item in date order."
            bodyClassName="p-0"
          >
            <div className="max-h-[600px] overflow-y-auto scroll-slim">
              <Table>
                <TableHeader className="sticky top-0 bg-card">
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Rate</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                    <TableHead className="text-right">Running qty</TableHead>
                    <TableHead className="text-right">Running value</TableHead>
                    <TableHead>Ref</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...state.stockMovements]
                    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
                    .slice(0, 200)
                    .map((m) => {
                      const item = state.items.find((i) => i.id === m.itemId);
                      const ref =
                        m.refType === "invoice"
                          ? state.invoices.find((i) => i.id === m.refId)?.number
                          : m.refType === "bill"
                          ? state.bills.find((b) => b.id === m.refId)?.number
                          : m.refType === "opening"
                          ? "Opening"
                          : "—";
                      return (
                        <TableRow key={m.id}>
                          <TableCell className="text-xs text-muted-foreground">{formatDate(m.date)}</TableCell>
                          <TableCell className="text-sm font-medium">{item?.name ?? m.itemId}</TableCell>
                          <TableCell>
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-medium ${
                                m.qty >= 0 ? "text-success" : "text-destructive"
                              }`}
                            >
                              {m.qty >= 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
                              {m.type}
                            </span>
                          </TableCell>
                          <TableCell className={`text-right text-sm tnum ${m.qty >= 0 ? "text-success" : "text-destructive"}`}>
                            {m.qty > 0 ? "+" : ""}{formatQty(m.qty)}
                          </TableCell>
                          <TableCell className="text-right text-xs tnum text-muted-foreground">{formatINR(m.rate)}</TableCell>
                          <TableCell className="text-right text-sm tnum">{formatINR(m.value)}</TableCell>
                          <TableCell className="text-right text-sm tnum font-medium">{formatQty(m.runningQty)}</TableCell>
                          <TableCell className="text-right text-sm tnum">{formatINR(m.runningValue)}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{ref}</TableCell>
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
            </div>
          </SectionCard>
        </TabsContent>
      </Tabs>

      {viewItem && <ItemDetailDrawer itemId={viewItem} onClose={() => setViewItem(null)} />}
    </div>
  );
}

function ItemDetailDrawer({
  itemId,
  onClose,
}: {
  itemId: string;
  onClose: () => void;
}) {
  const state = useStore();
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return null;
  // Snapshot movements are already in date order (server computes running
  // balances in the same pass) — take the last one so this drawer always
  // matches the valuation list.
  const movements = state.stockMovements.filter((m) => m.itemId === itemId);
  const last = movements[movements.length - 1];
  const qty = last?.runningQty ?? 0;
  const value = last?.runningValue ?? 0;
  const avgCost = qty > 0 ? Math.round(value / qty) : 0;
  // Only posted invoices/bills contribute to traded quantities — drafts
  // haven't moved stock and cancelled documents don't exist in stock terms.
  const saleInvoices = state.invoices.filter(
    (i) => i.status === "posted" && i.lines.some((l) => l.itemId === itemId),
  );
  const purchaseBills = state.bills.filter(
    (b) => b.status === "posted" && b.lines.some((l) => l.itemId === itemId),
  );
  const totalSold = saleInvoices.reduce(
    (s, i) => s + i.lines.filter((l) => l.itemId === itemId).reduce((sum, l) => sum + l.qty, 0),
    0,
  );
  const totalPurchased = purchaseBills.reduce(
    (s, b) => s + b.lines.filter((l) => l.itemId === itemId).reduce((sum, l) => sum + l.qty, 0),
    0,
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-background/80 backdrop-blur-sm">
      <div
        className="absolute inset-0"
        onClick={onClose}
        aria-label="Close"
      />
      <div className="relative z-10 w-full max-w-md overflow-y-auto scroll-slim border-l border-border bg-card shadow-xl">
        <div className="sticky top-0 flex items-center justify-between border-b border-border bg-card px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold">{item.name}</h2>
            <p className="text-xs text-muted-foreground">{item.sku} · HSN {item.hsn}</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted">
            ✕
          </button>
        </div>
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="On hand" value={`${formatQty(qty)} ${item.unit}`} />
            <Stat label="Avg cost" value={formatINR(avgCost)} />
            <Stat label="Stock value" value={formatINR(value)} />
            <Stat label="Sale price" value={formatINR(item.salePrice)} />
            <Stat label="Reorder level" value={`${formatQty(item.reorderLevel)} ${item.unit}`} />
            <Stat
              label="Status"
              value={qty <= item.reorderLevel ? "Low stock" : "In stock"}
              tone={qty <= item.reorderLevel ? "warning" : "success"}
            />
            <Stat label="Purchased (Oct)" value={`${formatQty(totalPurchased)} ${item.unit}`} />
            <Stat label="Sold (Oct)" value={`${formatQty(totalSold)} ${item.unit}`} />
          </div>

          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Movement history
            </p>
            <div className="space-y-1">
              {movements.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm"
                >
                  <div>
                    <p className="font-medium">{m.type}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(m.date)}</p>
                  </div>
                  <div className="text-right">
                    <p className={`tnum font-medium ${m.qty >= 0 ? "text-success" : "text-destructive"}`}>
                      {m.qty > 0 ? "+" : ""}{formatQty(m.qty)}
                    </p>
                    <p className="text-xs text-muted-foreground tnum">
                      bal {formatQty(m.runningQty)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "neutral" | "success" | "warning";
}) {
  const toneCls: Record<string, string> = {
    neutral: "text-foreground",
    success: "text-success",
    warning: "text-warning",
  };
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-0.5 text-sm font-semibold tnum ${toneCls[tone]}`}>{value}</p>
    </div>
  );
}
