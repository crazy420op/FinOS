import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { domainError, type StockLocation } from "@finos/domain";
import { loadWorkspace, runCommand, type Workspace } from "@/lib/server/workspace";
import { InputError, decimal, idempotencyKey, idempotencyReplay, jsonBody, optionalBusinessDate, optionalEnum, optionalString, requestHash, requiredBusinessDate, requiredExpectedVersion, requiredString } from "@/lib/server/commands";

type Resource = "locations" | "batches" | "reservations" | "transfers" | "stock" | "movements";
export type InventoryAction = "location.create" | "location.update" | "batch.create" | "batch.status" | "reservation.create" | "reservation.status" | "transfer.create" | "transfer.ship" | "transfer.receive" | "transfer.cancel";
const paise = (money: { paise: bigint }) => {
  const value = Number(money.paise);
  if (!Number.isSafeInteger(value)) throw new InputError("Stock value exceeds the supported display range");
  return value;
};

export async function readInventory(request: Request, resource: Resource, id?: string) {
  try {
    const { businessId } = await requireApiOrSession(request,"inventory.view",{ mutation: false });
    const workspace = await loadWorkspace(businessId);
    const { store, services } = workspace;
    const query = new URL(request.url).searchParams;
    const itemId = query.get("itemId") || undefined, locationId = query.get("locationId") || undefined;
    let data: unknown;
    switch (resource) {
      case "locations":
        data = id ? store.getLocation(businessId,id) : store.listLocations(businessId);
        if (!data) throw domainError("NOT_FOUND","Godown not found");
        break;
      case "batches":
        data = store.listBatches(businessId,itemId).map(batch => ({ ...batch,
          locations: store.listBatchCostings(businessId,{ itemId: batch.itemId,batchId: batch.id,locationId }).map(costing => ({ locationId: costing.locationId,quantity: costing.quantity.toString(),valuePaise: paise(costing.totalValue) })) }));
        break;
      case "reservations":
        data = store.listReservations(businessId,{ itemId,locationId }); break;
      case "transfers": data = store.listTransfers(businessId); break;
      case "movements":
        data = store.listMovements(businessId).filter(m => (!itemId || m.itemId === itemId) && (!locationId || m.locationId === locationId)).map(m => ({ ...m,quantity: m.quantity.toString(),valuePaise: paise(m.value) })); break;
      case "stock":
        data = store.listCosting(businessId).filter(c => (!itemId || c.itemId === itemId) && (!locationId || c.locationId === locationId)).map(c => ({ itemId: c.itemId,locationId: c.locationId,quantity: c.quantity.toString(),valuePaise: paise(c.totalValue),available: services.inventory.getAvailableQuantity(businessId,c.itemId,c.locationId).toString() }));
        break;
    }
    return setCors(apiOk(data,{ version: workspace.version?.toString(),count: Array.isArray(data) ? data.length : 1 }));
  } catch (error) { return setCors(handleApiError(error)); }
}

function booleanField(body: Record<string,unknown>, key: string): boolean | undefined {
  if (body[key] === undefined) return undefined;
  if (typeof body[key] !== "boolean") throw new InputError(`${key} must be a boolean`);
  return body[key];
}
function unlocked(workspace: Workspace, businessId: string, date: string) {
  if (workspace.store.isPeriodClosed(businessId,date.slice(0,7))) throw domainError("PERIOD_CLOSED","The stock movement period is closed");
}
function execute(workspace: Workspace, businessId: string, action: InventoryAction, body: Record<string,unknown>, id?: string): Record<string,unknown> {
  const inventory = workspace.services.inventory;
  const kinds = ["WAREHOUSE","STORE","TRANSIT","QUARANTINE","OTHER"] as const;
  switch (action) {
    case "location.create": {
      const location = inventory.createLocation(businessId,requiredString(body,"name"),{ code: optionalString(body,"code"),kind: optionalEnum(body,"kind",kinds),isDefault: booleanField(body,"isDefault"),address: optionalString(body,"address") });
      return { locationId: location.id,location };
    }
    case "location.update": {
      const prior = workspace.store.getLocation(businessId,id!);
      if (!prior) throw domainError("NOT_FOUND","Godown not found");
      if (body.active === false && (prior.isDefault || workspace.store.listCosting(businessId).some(c => c.locationId === id && !c.quantity.isZero()) || workspace.store.listTransfers(businessId).some(t => t.status === "IN_TRANSIT" && [t.sourceLocationId,t.targetLocationId].includes(id!)))) throw new InputError("A default godown, godown with stock, or godown with an in-transit transfer cannot be deactivated");
      const updates: Partial<StockLocation> = {};
      if (body.name !== undefined) updates.name = requiredString(body,"name");
      if (body.code !== undefined) updates.code = requiredString(body,"code");
      if (body.kind !== undefined) updates.kind = optionalEnum(body,"kind",kinds);
      if (body.address !== undefined) updates.address = requiredString(body,"address");
      if (body.active !== undefined) updates.active = booleanField(body,"active");
      if (body.isDefault !== undefined) updates.isDefault = booleanField(body,"isDefault");
      const location = inventory.updateLocation(businessId,id!,updates);
      return { locationId: location.id,location };
    }
    case "batch.create": {
      const batch = inventory.createBatch(businessId,requiredString(body,"itemId"),requiredString(body,"batchNumber"),{ manufacturingDate: optionalBusinessDate(body,"manufacturingDate"),expiryDate: optionalBusinessDate(body,"expiryDate") });
      return { batchId: batch.id,batch };
    }
    case "batch.status": {
      const status = optionalEnum(body,"status",["ACTIVE","QUARANTINED"] as const);
      if (!status) throw new InputError("Batch status must be ACTIVE or QUARANTINED");
      const batch = status === "ACTIVE" ? inventory.releaseQuarantine(businessId,id!) : inventory.quarantineBatch(businessId,id!,requiredString(body,"reason"));
      return { batchId: batch.id,batch };
    }
    case "reservation.create": {
      const expiry = optionalBusinessDate(body,"expiresAt");
      if (expiry && expiry < new Date().toISOString().slice(0,10)) throw new InputError("Reservation expiry cannot be in the past");
      const reservation = inventory.reserve(businessId,requiredString(body,"itemId"),requiredString(body,"locationId"),decimal(body.quantity),{ type: "MANUAL",id: requiredString(body,"reservedForId") },{ batchId: optionalString(body,"batchId"),notes: optionalString(body,"notes"),expiresAt: optionalBusinessDate(body,"expiresAt") });
      return { reservationId: reservation.id,reservation };
    }
    case "reservation.status": {
      const status = optionalEnum(body,"status",["RELEASED","CANCELLED"] as const);
      if (!status) throw new InputError("Reservations may only be released or cancelled here; fulfillment requires a stock issue");
      const reservation = status === "RELEASED" ? inventory.releaseReservation(businessId,id!) : inventory.cancelReservation(businessId,id!);
      return { reservationId: reservation.id,reservation };
    }
    case "transfer.create": {
      if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 100) throw new InputError("Transfer needs 1–100 lines");
      const lines = body.lines.map(row => {
        if (!row || typeof row !== "object" || Array.isArray(row)) throw new InputError("Each transfer line must be an object");
        const line = row as Record<string,unknown>;
        const itemId = requiredString(line,"itemId");
        if (!workspace.store.getItem(businessId,itemId)) throw domainError("NOT_FOUND","Transfer item not found");
        return { itemId,batchId: optionalString(line,"batchId"),quantity: decimal(line.quantity) };
      });
      const transfer = inventory.createTransfer(businessId,{ transferNumber: optionalString(body,"transferNumber"),sourceLocationId: requiredString(body,"sourceLocationId"),targetLocationId: requiredString(body,"targetLocationId"),transferDate: requiredBusinessDate(body,"transferDate"),notes: optionalString(body,"notes"),lines });
      return { transferId: transfer.id,transfer };
    }
    default: {
      const prior = workspace.store.getTransfer(businessId,id!);
      if (!prior) throw domainError("NOT_FOUND","Transfer not found");
      const today = new Date().toISOString().slice(0,10);
      const date = action === "transfer.cancel" ? (today < prior.transferDate ? prior.transferDate : today) : optionalBusinessDate(body,action === "transfer.ship" ? "shipDate" : "receiveDate") ?? today;
      if (date < prior.transferDate) throw new InputError("Movement date cannot precede the transfer date");
      if (action === "transfer.receive" && workspace.store.listMovements(businessId).some(m => m.transferId === id && m.source.kind === "TRANSFER_OUT" && m.businessDate > date)) throw new InputError("Receipt cannot precede dispatch");
      unlocked(workspace,businessId,date);
      const transfer = action === "transfer.ship" ? inventory.shipTransfer(businessId,id!,date)
        : action === "transfer.receive" ? inventory.receiveTransfer(businessId,id!,date)
        : inventory.cancelTransfer(businessId,id!,requiredString(body,"reason"));
      return { transferId: transfer.id,transfer };
    }
  }
}

export async function mutateInventory(request: Request, action: InventoryAction, id?: string) {
  try {
    const { businessId } = await requireApiOrSession(request,"inventory.manage",{ mutation: true });
    const body = await jsonBody(request);
    const key = idempotencyKey(request);
    if (!key?.trim()) throw new InputError("Idempotency-Key is required");
    const operation = `inventory.${action}${id ? `:${id}` : ""}`;
    const outcome = await runCommand(businessId,requiredExpectedVersion(request,body),workspace => {
      const result = workspace.services.idempotency.run(businessId,operation,key,requestHash(body),() => execute(workspace,businessId,action,body,id));
      return { ...result,...(result.result.location ? { location: result.result.location } : {}) };
    },idempotencyReplay(operation,key,body));
    return setCors(apiOk(outcome.result,{ version: outcome.version.toString() }));
  } catch (error) { return setCors(handleApiError(error)); }
}
export const inventoryOptions = () => setCors(new Response(null,{ status: 204 }));
