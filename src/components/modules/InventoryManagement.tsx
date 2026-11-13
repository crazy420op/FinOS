"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { postCommand } from "@/lib/commandClient";
import { readApiResponse } from "@/lib/client/apiResponse";
import { formatINR } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface Location { id: string; name: string; code?: string; active: boolean; isDefault?: boolean }
interface Batch { id: string; itemId: string; batchNumber: string; status: string; expiryDate?: string; locations: { locationId: string; quantity: string; valuePaise: number }[] }
interface Reservation { id: string; itemId: string; locationId: string; quantity: string; reservedForId: string; status: string }
interface Transfer { id: string; transferNumber: string; sourceLocationId: string; targetLocationId: string; transferDate: string; status: string; lines: { itemId: string; quantity: string; totalValue?: string }[] }
interface Stock { itemId: string; locationId: string; quantity: string; available: string; valuePaise: number }
interface Data { locations: Location[]; batches: Batch[]; reservations: Reservation[]; transfers: Transfer[]; stock: Stock[] }
const empty: Data = { locations: [],batches: [],reservations: [],transfers: [],stock: [] };
const base = "/api/v1/inventory";
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
type Area = "stock" | "locations" | "batches" | "reservations" | "transfers";

function Field({ label,children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-xs font-medium">{label}{children}</label>;
}

export function InventoryManagement() {
  const items = useStore(state => state.items);
  const [area,setArea] = useState<Area>("stock");
  const [data,setData] = useState<Data>(empty);
  const [location,setLocation] = useState("");
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [canManage,setCanManage] = useState(false);
  const [formOpen,setFormOpen] = useState(false);
  const [action,setAction] = useState<{ label: string; path: string; payload: Record<string,unknown>; reason?: boolean } | null>(null);
  const today = new Date().toISOString().slice(0,10);
  const itemName = (id: string) => items.find(item => item.id === id)?.name ?? id;
  const godownName = (id: string) => data.locations.find(godown => godown.id === id)?.name ?? id;

  const reload = useCallback(async () => {
    const resources = ["locations","batches","reservations","transfers","stock"] as const;
    const values = await Promise.all(resources.map(async resource => {
      const response = await readApiResponse<unknown[]>(await fetch(`${base}/${resource}`,{ cache: "no-store" }));
      if (!Array.isArray(response.data)) throw new Error("Inventory response was not a list");
      return response.data;
    }));
    setData(Object.fromEntries(resources.map((resource,index) => [resource,values[index]])) as unknown as Data);
  },[]);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const session = await readApiResponse<{ permissions?: string[] }>(await fetch("/api/auth/session",{ cache: "no-store" }));
        if (!active) return;
        setCanManage(session.data.permissions?.includes("inventory.manage") ?? false);
        await reload();
      } catch (caught) { if (active) setError(caught instanceof Error ? caught.message : "Inventory could not load"); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  },[reload]);

  async function save(path: string, payload: Record<string,unknown>) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await postCommand(path,payload);
      setFormOpen(false); setAction(null); setNotice("Inventory change saved.");
      await reload();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Inventory change failed"); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>;
    const payload: Record<string,unknown> = Object.fromEntries(Object.entries(fields).filter(([,value]) => value !== ""));
    if (area === "transfers") {
      payload.lines = [{ itemId: fields.itemId,quantity: fields.quantity,...(fields.batchId ? { batchId: fields.batchId } : {}) }];
      delete payload.itemId; delete payload.quantity; delete payload.batchId;
    }
    void save(`${base}/${area}`,payload);
  }
  const itemSelect = <select name="itemId" required className={selectClass} defaultValue=""><option value="" disabled>Select item</option>{items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>;
  const locationSelect = (name: string) => <select name={name} required className={selectClass} defaultValue=""><option value="" disabled>Select godown</option>{data.locations.filter(g => g.active).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>;
  const batchSelect = <select name="batchId" className={selectClass} defaultValue=""><option value="">Automatic / no specific batch</option>{data.batches.filter(b => b.status === "ACTIVE").map(b => <option key={b.id} value={b.id}>{itemName(b.itemId)} · {b.batchNumber}</option>)}</select>;
  const rowAction = (label: string,path: string,payload: Record<string,unknown>,reason = false) => canManage && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setAction({ label,path,payload,reason })}>{label}</Button>;
  const titles: Record<Area,string> = { stock: "Stock by godown",locations: "Godowns",batches: "Batches & expiry",reservations: "Reservations",transfers: "Transfers" };
  const singular: Record<Area,string> = { stock: "stock",locations: "godown",batches: "batch",reservations: "reservation",transfers: "transfer" };

  return <section className="space-y-3" aria-label="Inventory management">
    <div className="flex flex-wrap gap-2" aria-label="Inventory views">{Object.entries(titles).map(([key,title]) => <Button key={key} variant={area === key ? "default" : "outline"} size="sm" aria-pressed={area === key} onClick={() => { setArea(key as Area); setFormOpen(false); }}>{title}</Button>)}</div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">{titles[area]}</h2>
      <div className="flex items-center gap-2"><Button variant="outline" size="sm" disabled={busy || loading} onClick={() => { setError(""); void reload().catch(caught => setError(caught.message)); }}>Refresh inventory</Button>{canManage && area !== "stock" && <Button size="sm" onClick={() => setFormOpen(true)}>New {area === "locations" ? "godown" : area === "batches" ? "batch" : area === "reservations" ? "reservation" : "transfer"}</Button>}</div>
    </div>
    {error && <p role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm text-success">{notice}</p>}
    {loading ? <p role="status" className="p-4 text-sm">Loading inventory…</p> : <>
      {area === "stock" && <><Field label="Filter godown"><select aria-label="Filter godown" className={`${selectClass} max-w-xs`} value={location} onChange={event => setLocation(event.target.value)}><option value="">All godowns</option>{data.locations.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field><DataTable headings={["Item","Godown","On hand","Unreserved","Value at cost"]}>{data.stock.filter(row => !location || row.locationId === location).map(row => <TableRow key={`${row.itemId}:${row.locationId}`}><TableCell>{itemName(row.itemId)}</TableCell><TableCell>{godownName(row.locationId)}</TableCell><TableCell>{row.quantity}</TableCell><TableCell>{row.available}</TableCell><TableCell>{formatINR(row.valuePaise)}</TableCell></TableRow>)}</DataTable></>}
      {area === "locations" && <DataTable headings={["Godown","Code","Status","Default","Actions"]}>{data.locations.map(g => <TableRow key={g.id}><TableCell>{g.name}</TableCell><TableCell>{g.code || "—"}</TableCell><TableCell>{g.active ? "Active" : "Inactive"}</TableCell><TableCell>{g.isDefault ? "Default godown" : "—"}</TableCell><TableCell><div className="flex gap-2">{!g.isDefault && rowAction("Make default",`${base}/locations/${g.id}`,{ isDefault: true,active: true })}{!g.isDefault && rowAction(g.active ? "Deactivate" : "Activate",`${base}/locations/${g.id}`,{ active: !g.active })}</div></TableCell></TableRow>)}</DataTable>}
      {area === "batches" && <DataTable headings={["Item","Batch","Expiry","Status","On hand","Actions"]}>{data.batches.map(b => <TableRow key={b.id}><TableCell>{itemName(b.itemId)}</TableCell><TableCell>{b.batchNumber}</TableCell><TableCell>{b.expiryDate || "No expiry"}</TableCell><TableCell>{b.expiryDate && b.expiryDate < today ? "Expired" : b.status}</TableCell><TableCell>{b.locations.reduce((sum,l) => sum+Number(l.quantity),0)}</TableCell><TableCell>{b.status === "QUARANTINED" ? rowAction("Release quarantine",`${base}/batches/${b.id}`,{ status: "ACTIVE" }) : rowAction("Quarantine",`${base}/batches/${b.id}`,{ status: "QUARANTINED" },true)}</TableCell></TableRow>)}</DataTable>}
      {area === "reservations" && <DataTable headings={["Item","Godown","Quantity","Reference","Status","Actions"]}>{data.reservations.map(r => <TableRow key={r.id}><TableCell>{itemName(r.itemId)}</TableCell><TableCell>{godownName(r.locationId)}</TableCell><TableCell>{r.quantity}</TableCell><TableCell>{r.reservedForId}</TableCell><TableCell>{r.status}</TableCell><TableCell>{r.status === "ACTIVE" && rowAction("Release reservation",`${base}/reservations/${r.id}`,{ status: "RELEASED" })}</TableCell></TableRow>)}</DataTable>}
      {area === "transfers" && <><p className="text-xs text-muted-foreground">Dispatch removes source stock. Receive adds the same batch and cost to the destination. In-transit value remains on the transfer.</p><DataTable headings={["Reference","From → To","Date","Status","Lines","Actions"]}>{data.transfers.map(t => <TableRow key={t.id}><TableCell>{t.transferNumber}</TableCell><TableCell>{godownName(t.sourceLocationId)} → {godownName(t.targetLocationId)}</TableCell><TableCell>{t.transferDate}</TableCell><TableCell>{t.status}</TableCell><TableCell>{t.lines.map(l => `${itemName(l.itemId)} × ${l.quantity}`).join(", ")}</TableCell><TableCell><div className="flex gap-2">{t.status === "DRAFT" && rowAction("Dispatch",`${base}/transfers/${t.id}/ship`,{ shipDate: today })}{t.status === "IN_TRANSIT" && rowAction("Receive",`${base}/transfers/${t.id}/receive`,{ receiveDate: today })}{["DRAFT","IN_TRANSIT"].includes(t.status) && rowAction("Cancel transfer",`${base}/transfers/${t.id}/cancel`,{},true)}</div></TableCell></TableRow>)}</DataTable></>}
    </>}
    <Dialog open={formOpen} onOpenChange={open => !busy && setFormOpen(open)}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>New {singular[area]}</DialogTitle><DialogDescription>Create a {singular[area]} for this workspace.</DialogDescription></DialogHeader><form onSubmit={submit} className="grid gap-3">
      {area === "locations" ? <><Field label="Godown name"><Input name="name" required maxLength={120}/></Field><Field label="Code"><Input name="code" maxLength={30}/></Field><Field label="Address"><Input name="address" maxLength={500}/></Field></> : <Field label="Item">{itemSelect}</Field>}
      {area === "batches" && <><Field label="Batch number"><Input name="batchNumber" required maxLength={100}/></Field><Field label="Manufacturing date"><Input name="manufacturingDate" type="date"/></Field><Field label="Expiry date"><Input name="expiryDate" type="date"/></Field></>}
      {area === "reservations" && <><Field label="Godown">{locationSelect("locationId")}</Field><Field label="Reference"><Input name="reservedForId" required maxLength={100}/></Field><Field label="Reservation expiry"><Input name="expiresAt" type="date" min={today}/></Field></>}
      {area === "transfers" && <><Field label="Source godown">{locationSelect("sourceLocationId")}</Field><Field label="Destination godown">{locationSelect("targetLocationId")}</Field><Field label="Transfer date"><Input name="transferDate" type="date" required defaultValue={today}/></Field></>}
      {["reservations","transfers"].includes(area) && <><Field label="Batch">{batchSelect}</Field><Field label="Quantity"><Input name="quantity" type="number" min="0.000001" step="0.000001" required/></Field></>}
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form></DialogContent></Dialog>
    <Dialog open={Boolean(action)} onOpenChange={open => !busy && !open && setAction(null)}><DialogContent><DialogHeader><DialogTitle>{action?.label}</DialogTitle><DialogDescription>Confirm this inventory change.</DialogDescription></DialogHeader><form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (!action) return; const reason = new FormData(event.currentTarget).get("reason"); void save(action.path,{ ...action.payload,...(reason ? { reason } : {}) }); }}>{action?.reason && <Field label="Reason"><Input name="reason" required maxLength={500}/></Field>}<Button disabled={busy} type="submit">{busy ? "Saving…" : "Confirm"}</Button>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}</form></DialogContent></Dialog>
  </section>;
}

function DataTable({ headings,children }: { headings: string[]; children: ReactNode[] }) {
  return <div className="overflow-x-auto rounded-md border"><Table><TableHeader><TableRow>{headings.map(heading => <TableHead key={heading} className="whitespace-nowrap">{heading}</TableHead>)}</TableRow></TableHeader><TableBody>{children.length ? children : <TableRow><TableCell colSpan={headings.length} className="py-8 text-center text-muted-foreground">No records in this view.</TableCell></TableRow>}</TableBody></Table></div>;
}
