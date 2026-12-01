import type { BusinessDate } from "../dates.js";
import { domainError } from "../errors.js";
import { newId } from "../ids.js";
import { Decimal, Money, proratePaise, roundHalfUpDiv } from "../money/index.js";
import type { InventoryStore } from "./store.js";
import type {
  Batch,
  BatchCostingRecord,
  CostingRecord,
  LocationKind,
  StockLocation,
  StockLocationAddress,
  StockMovementSource,
  StockReservation,
  StockTransfer,
  StockTransferLine,
} from "./types.js";

export class InventoryService {
  constructor(private readonly store: InventoryStore) {}

  // ---- locations -----------------------------------------------------------
  createLocation(
    businessId: string,
    name: string,
    options?: {
      code?: string;
      kind?: LocationKind;
      isDefault?: boolean;
      address?: StockLocationAddress | string;
    },
  ): StockLocation {
    const existing = this.store.listLocations(businessId);
    let isDefault = options?.isDefault ?? false;

    if (existing.length === 0 && options?.isDefault === undefined) {
      isDefault = true;
    }

    if (isDefault) {
      for (const loc of existing) {
        if (loc.isDefault) {
          this.store.updateLocation({ ...loc, isDefault: false });
        }
      }
    }

    const location: StockLocation = {
      id: newId("loc"),
      businessId,
      name,
      active: true,
      code: options?.code,
      kind: options?.kind ?? "WAREHOUSE",
      isDefault,
      address: options?.address,
    };
    this.store.insertLocation(location);
    return location;
  }

  updateLocation(
    businessId: string,
    locationId: string,
    updates: Partial<Omit<StockLocation, "id" | "businessId">>,
  ): StockLocation {
    const current = this.store.getLocation(businessId, locationId);
    if (!current) throw domainError("NOT_FOUND", `Location ${locationId} not found`);

    if (updates.isDefault) {
      for (const loc of this.store.listLocations(businessId)) {
        if (loc.id !== locationId && loc.isDefault) {
          this.store.updateLocation({ ...loc, isDefault: false });
        }
      }
    }

    const updated: StockLocation = {
      ...current,
      ...updates,
      id: current.id,
      businessId: current.businessId,
    };
    this.store.updateLocation(updated);
    return updated;
  }

  getDefaultLocation(businessId: string): StockLocation {
    const loc = this.store.getDefaultLocation(businessId);
    if (!loc) throw domainError("NOT_FOUND", "No active stock location");
    return loc;
  }

  setDefaultLocation(businessId: string, locationId: string): StockLocation {
    return this.updateLocation(businessId, locationId, { isDefault: true, active: true });
  }

  resolveLocation(businessId: string, locationId?: string): StockLocation {
    if (locationId) {
      const loc = this.store.getLocation(businessId, locationId);
      if (!loc || !loc.active) {
        throw domainError("NOT_FOUND", `Location ${locationId} not found or inactive`);
      }
      return loc;
    }
    return this.getDefaultLocation(businessId);
  }

  // ---- batches -------------------------------------------------------------
  createBatch(
    businessId: string,
    itemId: string,
    batchNumber: string,
    options?: {
      manufacturingDate?: BusinessDate;
      expiryDate?: BusinessDate;
      attributes?: Record<string, unknown>;
    },
  ): Batch {
    if (!batchNumber.trim()) {
      throw domainError("VALIDATION_ERROR", "Batch number cannot be empty");
    }
    const existing = this.store.findBatchByNumber(businessId, itemId, batchNumber);
    if (existing) {
      throw domainError("VALIDATION_ERROR", `Batch "${batchNumber}" already exists for item ${itemId}`);
    }
    if (options?.manufacturingDate && options?.expiryDate && options.expiryDate < options.manufacturingDate) {
      throw domainError("VALIDATION_ERROR", `Expiry date ${options.expiryDate} cannot precede manufacturing date ${options.manufacturingDate}`);
    }

    const now = new Date().toISOString();
    const batch: Batch = {
      id: newId("btc"),
      businessId,
      itemId,
      batchNumber,
      manufacturingDate: options?.manufacturingDate,
      expiryDate: options?.expiryDate,
      status: "ACTIVE",
      attributes: options?.attributes,
      createdAt: now,
      updatedAt: now,
    };
    this.store.insertBatch(batch);
    return batch;
  }

  getOrCreateBatch(
    businessId: string,
    itemId: string,
    batchNumber: string,
    options?: {
      manufacturingDate?: BusinessDate;
      expiryDate?: BusinessDate;
      attributes?: Record<string, unknown>;
    },
  ): Batch {
    const existing = this.store.findBatchByNumber(businessId, itemId, batchNumber);
    if (existing) return existing;
    return this.createBatch(businessId, itemId, batchNumber, options);
  }

  getOrCreateDefaultBatch(businessId: string, itemId: string): Batch {
    return this.getOrCreateBatch(businessId, itemId, "DEFAULT");
  }

  quarantineBatch(businessId: string, batchId: string, reason?: string): Batch {
    const batch = this.store.getBatch(businessId, batchId);
    if (!batch) throw domainError("NOT_FOUND", `Batch ${batchId} not found`);
    const updated: Batch = {
      ...batch,
      status: "QUARANTINED",
      attributes: { ...batch.attributes, quarantineReason: reason },
      updatedAt: new Date().toISOString(),
    };
    this.store.updateBatch(updated);
    return updated;
  }

  releaseQuarantine(businessId: string, batchId: string): Batch {
    const batch = this.store.getBatch(businessId, batchId);
    if (!batch) throw domainError("NOT_FOUND", `Batch ${batchId} not found`);
    const updated: Batch = {
      ...batch,
      status: "ACTIVE",
      updatedAt: new Date().toISOString(),
    };
    this.store.updateBatch(updated);
    return updated;
  }

  assertBatchUsable(batch: Batch, businessDate: BusinessDate): void {
    if (batch.status === "QUARANTINED") {
      throw domainError("VALIDATION_ERROR", `Batch ${batch.batchNumber} is quarantined`);
    }
    if (batch.status === "EXPIRED" || (batch.expiryDate && batch.expiryDate < businessDate)) {
      throw domainError("VALIDATION_ERROR", `Batch ${batch.batchNumber} has expired on ${batch.expiryDate}`);
    }
  }

  // ---- reservations --------------------------------------------------------
  reserve(
    businessId: string,
    itemId: string,
    locationId: string,
    quantity: Decimal,
    reservedFor: { type: string; id: string },
    options?: { batchId?: string; expiresAt?: string; notes?: string },
  ): StockReservation {
    if (!quantity.greaterThan(Decimal.zero())) {
      throw domainError("VALIDATION_ERROR", "Reserved quantity must be positive");
    }
    this.ensureLocation(businessId, locationId);

    if (options?.batchId) {
      const batch = this.store.getBatch(businessId, options.batchId);
      if (!batch) throw domainError("NOT_FOUND", `Batch ${options.batchId} not found`);
      if (batch.itemId !== itemId) throw domainError("VALIDATION_ERROR", "Batch does not belong to the reserved item");
      this.assertBatchUsable(batch, new Date().toISOString().slice(0,10));
      if (this.getAvailableQuantity(businessId,itemId,locationId).lessThan(quantity)) throw domainError("INSUFFICIENT_STOCK", "Insufficient unreserved godown stock");
      const available = this.getAvailableQuantity(businessId, itemId, locationId, options.batchId);
      if (available.lessThan(quantity)) {
        throw domainError(
          "INSUFFICIENT_STOCK",
          `Insufficient unreserved stock in batch ${batch.batchNumber}: have ${available}, need ${quantity}`,
        );
      }
    } else {
      const available = this.getAvailableQuantity(businessId, itemId, locationId);
      if (available.lessThan(quantity)) {
        throw domainError(
          "INSUFFICIENT_STOCK",
          `Insufficient unreserved stock at location ${locationId}: have ${available}, need ${quantity}`,
        );
      }
    }

    const reservation: StockReservation = {
      id: newId("res"),
      businessId,
      itemId,
      locationId,
      batchId: options?.batchId,
      quantity,
      reservedForType: reservedFor.type,
      reservedForId: reservedFor.id,
      status: "ACTIVE",
      notes: options?.notes,
      createdAt: new Date().toISOString(),
      expiresAt: options?.expiresAt,
    };
    this.store.insertReservation(reservation);
    return reservation;
  }

  fulfillReservation(businessId: string, reservationId: string): StockReservation {
    const reservation = this.store.getReservation(businessId, reservationId);
    if (!reservation) throw domainError("NOT_FOUND", `Reservation ${reservationId} not found`);
    if (reservation.status !== "ACTIVE") {
      throw domainError("INVALID_STATE_TRANSITION", `Reservation ${reservationId} is not ACTIVE`);
    }
    const updated: StockReservation = { ...reservation, status: "FULFILLED" };
    this.store.updateReservation(updated);
    return updated;
  }

  releaseReservation(businessId: string, reservationId: string): StockReservation {
    const reservation = this.store.getReservation(businessId, reservationId);
    if (!reservation) throw domainError("NOT_FOUND", `Reservation ${reservationId} not found`);
    if (reservation.status !== "ACTIVE") {
      throw domainError("INVALID_STATE_TRANSITION", `Reservation ${reservationId} is not ACTIVE`);
    }
    const updated: StockReservation = { ...reservation, status: "RELEASED" };
    this.store.updateReservation(updated);
    return updated;
  }

  cancelReservation(businessId: string, reservationId: string): StockReservation {
    const reservation = this.store.getReservation(businessId, reservationId);
    if (!reservation) throw domainError("NOT_FOUND", `Reservation ${reservationId} not found`);
    if (reservation.status !== "ACTIVE") throw domainError("INVALID_STATE_TRANSITION", "Only an active reservation can be cancelled");
    const updated: StockReservation = { ...reservation, status: "CANCELLED" };
    this.store.updateReservation(updated);
    return updated;
  }

  getReservedQuantity(businessId: string, itemId: string, locationId: string, batchId?: string): Decimal {
    return this.store
      .listReservations(businessId, { itemId, locationId, status: "ACTIVE" })
      .filter((r) => !batchId || r.batchId === batchId)
      .reduce((sum, r) => sum.add(r.quantity), Decimal.zero());
  }

  getAvailableQuantity(businessId: string, itemId: string, locationId: string, batchId?: string): Decimal {
    if (batchId) {
      const bCost = this.batchCosting(businessId, itemId, locationId, batchId);
      const reserved = this.getReservedQuantity(businessId, itemId, locationId, batchId);
      const diff = bCost.quantity.sub(reserved);
      return diff.isNegative() ? Decimal.zero() : diff;
    }
    const totalCost = this.costing(businessId, itemId, locationId);
    const reserved = this.getReservedQuantity(businessId, itemId, locationId);
    const diff = totalCost.quantity.sub(reserved);
    return diff.isNegative() ? Decimal.zero() : diff;
  }

  // ---- receive -------------------------------------------------------------
  /**
   * Receive stock (purchase/opening/return/transfer). `totalCost` is the total value
   * added to inventory for `quantity`.
   */
  receive(
    businessId: string,
    itemId: string,
    locationId: string,
    quantity: Decimal,
    totalCost: Money,
    source: StockMovementSource,
    businessDate: BusinessDate,
    reason?: string,
    options?: {
      batchId?: string;
      batchNumber?: string;
      manufacturingDate?: BusinessDate;
      expiryDate?: BusinessDate;
      transferId?: string;
    },
  ): { movementId: string; costing: CostingRecord; batchCosting: BatchCostingRecord; batch: Batch } {
    if (!quantity.greaterThan(Decimal.zero())) {
      throw domainError("VALIDATION_ERROR", "Received quantity must be positive");
    }
    if (totalCost.isNegative()) throw domainError("VALIDATION_ERROR", "Received cost cannot be negative");
    this.ensureLocation(businessId, locationId);
    this.assertNotBackdated(businessId, itemId, locationId, businessDate);
    if (this.store.hasMovementSource(businessId, source)) {
      throw domainError("DUPLICATE_POSTING", `Stock source ${source.kind}/${source.id} action "${source.action}" already applied`);
    }

    let batch: Batch;
    if (options?.batchId) {
      const found = this.store.getBatch(businessId, options.batchId);
      if (!found) throw domainError("NOT_FOUND", `Batch ${options.batchId} not found`);
      if (found.itemId !== itemId) {
        throw domainError("VALIDATION_ERROR", `Batch ${options.batchId} does not belong to item ${itemId}`);
      }
      batch = found;
    } else if (options?.batchNumber) {
      batch = this.getOrCreateBatch(businessId, itemId, options.batchNumber, {
        manufacturingDate: options.manufacturingDate,
        expiryDate: options.expiryDate,
      });
    } else {
      batch = this.getOrCreateDefaultBatch(businessId, itemId);
    }

    const current = this.ensureCosting(businessId, itemId, locationId, businessDate);
    const next: CostingRecord = {
      ...current,
      quantity: current.quantity.add(quantity),
      totalValue: current.totalValue.add(totalCost),
      updatedAt: businessDate,
    };

    const currentBatchCosting = this.ensureBatchCosting(businessId, itemId, locationId, batch.id, businessDate);
    const nextBatchCosting: BatchCostingRecord = {
      ...currentBatchCosting,
      quantity: currentBatchCosting.quantity.add(quantity),
      totalValue: currentBatchCosting.totalValue.add(totalCost),
      updatedAt: businessDate,
    };

    this.store.insertMovement({
      id: newId("stk"),
      businessId,
      itemId,
      locationId,
      quantity,
      value: totalCost,
      source,
      businessDate,
      reason,
      batchId: batch.id,
      transferId: options?.transferId,
    });

    this.store.upsertCosting(next);
    this.store.upsertBatchCosting(nextBatchCosting);

    return { movementId: source.id, costing: next, batchCosting: nextBatchCosting, batch };
  }

  // ---- issue (FEFO batch allocation) ---------------------------------------
  /**
   * Issue stock for a sale/transfer/consumption, returning COGS using moving
   * weighted-average cost. Uses FEFO (First-Expired, First-Out) across non-expired,
   * non-quarantined batches when no specific batch is requested.
   */
  issue(
    businessId: string,
    itemId: string,
    locationId: string,
    quantity: Decimal,
    source: StockMovementSource,
    businessDate: BusinessDate,
    options?: {
      batchId?: string;
      reservationId?: string;
      transferId?: string;
    },
  ): {
    movementId: string;
    cogs: Money;
    costing: CostingRecord;
    batchAllocations: Array<{ batchId: string; quantity: Decimal; cost: Money }>;
  } {
    if (!quantity.greaterThan(Decimal.zero())) {
      throw domainError("VALIDATION_ERROR", "Issued quantity must be positive");
    }
    this.ensureLocation(businessId, locationId);
    this.assertNotBackdated(businessId, itemId, locationId, businessDate);
    if (this.store.hasMovementSource(businessId, source)) {
      throw domainError("DUPLICATE_POSTING", `Stock source ${source.kind}/${source.id} action "${source.action}" already applied`);
    }

    const current = this.ensureCosting(businessId, itemId, locationId, businessDate);
    if (current.quantity.lessThan(quantity)) {
      throw domainError(
        "INSUFFICIENT_STOCK",
        `Insufficient stock for item ${itemId}: have ${current.quantity}, need ${quantity}`,
      );
    }

    let reservation: StockReservation | undefined;
    let requestedBatchId = options?.batchId;
    if (options?.reservationId) {
      const res = this.store.getReservation(businessId, options.reservationId);
      if (!res || res.status !== "ACTIVE") {
        throw domainError("NOT_FOUND", `Active reservation ${options.reservationId} not found`);
      }
      if (res.itemId !== itemId || res.locationId !== locationId) {
        throw domainError("VALIDATION_ERROR", `Reservation ${options.reservationId} does not match the requested item and location`);
      }
      if (!res.quantity.equals(quantity)) {
        throw domainError("VALIDATION_ERROR", `Reservation ${options.reservationId} must be consumed for its full quantity ${res.quantity}`);
      }
      if (requestedBatchId && res.batchId && requestedBatchId !== res.batchId) {
        throw domainError("VALIDATION_ERROR", `Reservation ${options.reservationId} is tied to a different batch`);
      }
      requestedBatchId = requestedBatchId ?? res.batchId;
      reservation = res;
    } else {
      const reserved = this.getReservedQuantity(businessId, itemId, locationId);
      const unreserved = current.quantity.sub(reserved);
      if (unreserved.lessThan(quantity)) {
        throw domainError(
          "INSUFFICIENT_STOCK",
          `Insufficient unreserved stock for item ${itemId}: total ${current.quantity}, reserved ${reserved}, requested ${quantity}`,
        );
      }
    }

    // Determine batch allocation (FEFO or targeted)
    const allocations: Array<{ batch: Batch; batchCosting: BatchCostingRecord; quantity: Decimal }> = [];

    if (requestedBatchId) {
      const batch = this.store.getBatch(businessId, requestedBatchId);
      if (!batch) throw domainError("NOT_FOUND", `Batch ${requestedBatchId} not found`);
      if (batch.itemId !== itemId) {
        throw domainError("VALIDATION_ERROR", `Batch ${requestedBatchId} does not belong to item ${itemId}`);
      }
      this.assertBatchUsable(batch, businessDate);
      const bCost = this.ensureBatchCosting(businessId, itemId, locationId, batch.id, businessDate);
      const heldForOthers = this.getReservedQuantity(businessId,itemId,locationId,batch.id).sub(reservation?.batchId === batch.id ? reservation.quantity : Decimal.zero());
      if (bCost.quantity.sub(heldForOthers).lessThan(quantity)) throw domainError("INSUFFICIENT_STOCK", "Insufficient unreserved batch stock");
      if (bCost.quantity.lessThan(quantity)) {
        throw domainError(
          "INSUFFICIENT_STOCK",
          `Insufficient stock in batch ${batch.batchNumber}: have ${bCost.quantity}, need ${quantity}`,
        );
      }
      allocations.push({ batch, batchCosting: bCost, quantity });
    } else {
      // FEFO: fetch available batch costings with quantity > 0
      const availableBatchCostings = this.store
        .listBatchCostings(businessId, { itemId, locationId })
        .filter((c) => c.quantity.greaterThan(Decimal.zero()));

      const candidateBatches: Array<{ batch: Batch; batchCosting: BatchCostingRecord; availableQuantity: Decimal }> = [];
      for (const bc of availableBatchCostings) {
        const batch = this.store.getBatch(businessId, bc.batchId);
        if (!batch) continue;
        // Quarantine check
        if (batch.status === "QUARANTINED") continue;
        // Expiry check
        if (batch.status === "EXPIRED" || (batch.expiryDate && batch.expiryDate < businessDate)) continue;
        const reservedForBatch = this.getReservedQuantity(businessId, itemId, locationId, batch.id);
        const availableQuantity = bc.quantity.sub(reservedForBatch);
        if (availableQuantity.greaterThan(Decimal.zero())) {
          candidateBatches.push({
            batch,
            batchCosting: bc,
            availableQuantity,
          });
        }
      }

      // Sort candidate batches by FEFO:
      // 1) Expiring batches first, ordered by expiryDate ASC
      // 2) Non-expiring batches next, ordered by mfgDate ASC or id ASC
      candidateBatches.sort((a, b) => {
        const expA = a.batch.expiryDate;
        const expB = b.batch.expiryDate;
        if (expA && expB) return expA.localeCompare(expB);
        if (expA && !expB) return -1;
        if (!expA && expB) return 1;
        const mfgA = a.batch.manufacturingDate ?? "";
        const mfgB = b.batch.manufacturingDate ?? "";
        if (mfgA && mfgB) return mfgA.localeCompare(mfgB);
        return a.batch.id.localeCompare(b.batch.id);
      });

      let remaining = quantity;
      for (const candidate of candidateBatches) {
        if (remaining.isZero()) break;
        const take = candidate.availableQuantity.greaterThan(remaining)
          ? remaining
          : candidate.availableQuantity;
        allocations.push({ batch: candidate.batch, batchCosting: candidate.batchCosting, quantity: take });
        remaining = remaining.sub(take);
      }

      if (remaining.greaterThan(Decimal.zero())) {
        throw domainError(
          "INSUFFICIENT_STOCK",
          `Insufficient eligible stock across active non-expired batches for item ${itemId}: need ${quantity}`,
        );
      }
    }

    // Deduct each batch costing and collect batchAllocations
    const batchAllocations: Array<{ batchId: string; quantity: Decimal; cost: Money }> = [];
    let totalCostPaise = 0n;

    for (let i = 0; i < allocations.length; i++) {
      const alloc = allocations[i]!;
      const batchCogsPaise = alloc.batchCosting.quantity.isZero()
        ? 0n
        : roundHalfUpDiv(
            alloc.batchCosting.totalValue.paise * alloc.quantity.unscaled,
            alloc.batchCosting.quantity.unscaled,
          );
      totalCostPaise += batchCogsPaise;
      const batchCogs = Money.fromPaise(batchCogsPaise);

      const remBatchQty = alloc.batchCosting.quantity.sub(alloc.quantity);
      const remBatchVal = remBatchQty.isZero()
        ? Money.zero()
        : alloc.batchCosting.totalValue.sub(batchCogs);

      const nextBatchCosting: BatchCostingRecord = {
        ...alloc.batchCosting,
        quantity: remBatchQty,
        totalValue: remBatchVal.isNegative() ? Money.zero() : remBatchVal,
        updatedAt: businessDate,
      };

      this.store.upsertBatchCosting(nextBatchCosting);
      batchAllocations.push({ batchId: alloc.batch.id, quantity: alloc.quantity, cost: batchCogs });
    }

    const cogs = Money.fromPaise(totalCostPaise);
    const remainingQuantity = current.quantity.sub(quantity);
    const remTotalValue = current.totalValue.sub(cogs);
    const next: CostingRecord = {
      ...current,
      quantity: remainingQuantity,
      totalValue: remainingQuantity.isZero() || remTotalValue.isNegative() ? Money.zero() : remTotalValue,
      updatedAt: businessDate,
    };

    // Movements: if single batch, preserve the exact source; if multi-batch, key each movement uniquely
    if (allocations.length === 1) {
      this.store.insertMovement({
        id: newId("stk"),
        businessId,
        itemId,
        locationId,
        quantity: quantity.negate(),
        value: cogs.negate(),
        source,
        businessDate,
        batchId: allocations[0]!.batch.id,
        transferId: options?.transferId,
      });
    } else {
      for (let i = 0; i < allocations.length; i++) {
        const alloc = allocations[i]!;
        const batchCost = batchAllocations[i]!.cost;
        this.store.insertMovement({
          id: newId("stk"),
          businessId,
          itemId,
          locationId,
          quantity: alloc.quantity.negate(),
          value: batchCost.negate(),
          source: {
            kind: source.kind,
            id: source.id,
            action: i === 0 ? source.action : `${source.action}:${i}`,
          },
          businessDate,
          batchId: alloc.batch.id,
          transferId: options?.transferId,
        });
      }
    }

    this.store.upsertCosting(next);

    if (reservation) {
      this.fulfillReservation(businessId, reservation.id);
    }

    return { movementId: source.id, cogs, costing: next, batchAllocations };
  }

  // ---- issueAtCost ---------------------------------------------------------
  /**
   * Remove stock at a known original cost (e.g. purchase return).
   */
  issueAtCost(
    businessId: string,
    itemId: string,
    locationId: string,
    quantity: Decimal,
    originalCost: Money,
    source: StockMovementSource,
    businessDate: BusinessDate,
    reason?: string,
    options?: { batchId?: string; transferId?: string },
  ): { movementId: string; cogs: Money; costing: CostingRecord; costDifference: Money } {
    if (!quantity.greaterThan(Decimal.zero())) {
      throw domainError("VALIDATION_ERROR", "Returned quantity must be positive");
    }
    if (originalCost.isNegative()) {
      throw domainError("VALIDATION_ERROR", "Returned cost cannot be negative");
    }
    this.ensureLocation(businessId, locationId);
    this.assertNotBackdated(businessId, itemId, locationId, businessDate);
    if (this.store.hasMovementSource(businessId, source)) {
      throw domainError("DUPLICATE_POSTING", `Stock source ${source.kind}/${source.id} action "${source.action}" already applied`);
    }
    const current = this.ensureCosting(businessId, itemId, locationId, businessDate);
    if (current.quantity.lessThan(quantity)) {
      throw domainError(
        "INSUFFICIENT_STOCK",
        `Insufficient stock for item ${itemId}: have ${current.quantity}, need ${quantity}`,
      );
    }

    const batch = options?.batchId
      ? this.store.getBatch(businessId, options.batchId)
      : this.getOrCreateDefaultBatch(businessId, itemId);
    const batchId = batch?.id;

    if (options?.batchId && !batch) {
      throw domainError("NOT_FOUND", `Batch ${options.batchId} not found`);
    }
    if (batch && batch.itemId !== itemId) {
      throw domainError("VALIDATION_ERROR", `Batch ${batch.id} does not belong to item ${itemId}`);
    }

    if (batchId) {
      const bCost = this.ensureBatchCosting(businessId, itemId, locationId, batchId, businessDate);
      if (bCost.quantity.lessThan(quantity)) {
        throw domainError(
          "INSUFFICIENT_STOCK",
          `Insufficient stock in batch ${batch?.batchNumber ?? batchId}: have ${bCost.quantity}, need ${quantity}`,
        );
      }
      const remBQty = bCost.quantity.sub(quantity);
      const nextBCost: BatchCostingRecord = {
        ...bCost,
        quantity: remBQty.isNegative() ? Decimal.zero() : remBQty,
        totalValue: remBQty.isZero() ? Money.zero() : (bCost.totalValue.greaterThan(originalCost) ? bCost.totalValue.sub(originalCost) : Money.zero()),
        updatedAt: businessDate,
      };
      this.store.upsertBatchCosting(nextBCost);
    }

    const remainingQuantity = current.quantity.sub(quantity);
    const credited = remainingQuantity.isZero()
      ? current.totalValue
      : originalCost.greaterThan(current.totalValue)
        ? current.totalValue
        : originalCost;
    const next: CostingRecord = {
      ...current,
      quantity: remainingQuantity,
      totalValue: current.totalValue.sub(credited),
      updatedAt: businessDate,
    };
    this.store.insertMovement({
      id: newId("stk"),
      businessId,
      itemId,
      locationId,
      quantity: quantity.negate(),
      value: credited.negate(),
      source,
      businessDate,
      reason,
      batchId,
      transferId: options?.transferId,
    });
    this.store.upsertCosting(next);
    return {
      movementId: source.id,
      cogs: credited,
      costing: next,
      costDifference: originalCost.sub(credited),
    };
  }

  // ---- adjust --------------------------------------------------------------
  adjust(
    businessId: string,
    itemId: string,
    locationId: string,
    deltaQuantity: Decimal,
    reason: string,
    businessDate: BusinessDate,
    unitValue?: Money,
    adjustmentId: string = newId("adj"),
    options?: { batchId?: string },
  ): CostingRecord {
    if (!reason.trim()) throw domainError("VALIDATION_ERROR", "A stock adjustment reason is required");
    if (deltaQuantity.isZero()) throw domainError("VALIDATION_ERROR", "Adjustment quantity cannot be zero");
    if (unitValue?.isNegative()) {
      throw domainError("VALIDATION_ERROR", "Adjustment unit value cannot be negative");
    }
    const current = this.ensureCosting(businessId, itemId, locationId, businessDate);
    if (deltaQuantity.greaterThan(Decimal.zero())) {
      const perUnit = unitValue ?? this.averageCost(current);
      if (!perUnit) {
        throw domainError(
          "VALIDATION_ERROR",
          "A unit value is required to increase stock with no existing costing basis",
        );
      }
      // deltaQuantity is a public input and may arrive at any decimal scale.
      const totalValue = Money.fromPaise(
        proratePaise(perUnit.paise, deltaQuantity, Decimal.one()),
      );
      return this.receive(
        businessId,
        itemId,
        locationId,
        deltaQuantity,
        totalValue,
        { kind: "STOCK_ADJUSTMENT", id: adjustmentId, action: "increase" },
        businessDate,
        reason,
        options,
      ).costing;
    }
    const issued = deltaQuantity.negate();
    if (issued.greaterThan(current.quantity)) {
      throw domainError(
        "INSUFFICIENT_STOCK",
        `Adjustment ${issued} exceeds stock on hand ${current.quantity}`,
      );
    }
    const average = this.averageCost(current) ?? Money.zero();
    const totalValue = Money.fromPaise(
      proratePaise(average.paise, issued, Decimal.one()),
    );
    return this.issueAtCost(
      businessId,
      itemId,
      locationId,
      issued,
      totalValue,
      { kind: "STOCK_ADJUSTMENT", id: adjustmentId, action: "decrease" },
      businessDate,
      reason,
      options,
    ).costing;
  }

  // ---- two-stage stock transfers -------------------------------------------
  /**
   * Stage 1: Create a stock transfer draft between godowns.
   */
  createTransfer(
    businessId: string,
    input: {
      transferNumber?: string;
      sourceLocationId: string;
      targetLocationId: string;
      transferDate: BusinessDate;
      notes?: string;
      lines: Array<{
        id?: string;
        itemId: string;
        batchId?: string;
        quantity: Decimal;
      }>;
    },
  ): StockTransfer {
    if (input.sourceLocationId === input.targetLocationId) {
      throw domainError("VALIDATION_ERROR", "Source and target locations must be different");
    }
    this.ensureLocation(businessId, input.sourceLocationId);
    this.ensureLocation(businessId, input.targetLocationId);
    if (!input.lines.length) {
      throw domainError("VALIDATION_ERROR", "Transfer requires at least one line");
    }
    for (const l of input.lines) {
      if (!l.quantity.greaterThan(Decimal.zero())) {
        throw domainError("VALIDATION_ERROR", "Transfer quantity must be positive");
      }
    }

    const transferId = newId("trf");
    const transferNumber = input.transferNumber ?? `TRF-${Date.now()}`;
    const lines: StockTransferLine[] = input.lines.map((l) => ({
      id: l.id ?? newId("trfl"),
      transferId,
      itemId: l.itemId,
      batchId: l.batchId,
      quantity: l.quantity,
      receivedQuantity: Decimal.zero(),
    }));

    const transfer: StockTransfer = {
      id: transferId,
      businessId,
      transferNumber,
      sourceLocationId: input.sourceLocationId,
      targetLocationId: input.targetLocationId,
      status: "DRAFT",
      transferDate: input.transferDate,
      notes: input.notes,
      lines,
      createdAt: new Date().toISOString(),
    };

    this.store.insertTransfer(transfer);
    return transfer;
  }

  /**
   * Stage 2: Dispatch transfer (DRAFT → IN_TRANSIT).
   * Stock is issued from source location at moving average cost and total value is recorded.
   */
  shipTransfer(businessId: string, transferId: string, shipDate?: BusinessDate): StockTransfer {
    const transfer = this.store.getTransfer(businessId, transferId);
    if (!transfer) throw domainError("NOT_FOUND", `Transfer ${transferId} not found`);
    if (transfer.status !== "DRAFT") {
      throw domainError("INVALID_STATE_TRANSITION", `Transfer ${transferId} is not in DRAFT status (found ${transfer.status})`);
    }

    const effectiveShipDate = shipDate ?? transfer.transferDate;
    const updatedLines: StockTransferLine[] = [];

    for (const line of transfer.lines) {
      const { batchAllocations } = this.issue(
        businessId,
        line.itemId,
        transfer.sourceLocationId,
        line.quantity,
        { kind: "TRANSFER_OUT", id: transfer.id, action: `ship:${line.id}` },
        effectiveShipDate,
        { batchId: line.batchId, transferId: transfer.id },
      );
      batchAllocations.forEach((allocation, index) => {
        const unitValue = Money.fromPaise(
          roundHalfUpDiv(allocation.cost.paise * 1_000_000n, allocation.quantity.unscaled),
        );
        updatedLines.push({
          ...line,
          id: index === 0 ? line.id : newId("trfl"),
          batchId: allocation.batchId,
          quantity: allocation.quantity,
          receivedQuantity: Decimal.zero(),
          unitValue,
          totalValue: allocation.cost,
        });
      });
    }

    const shipped: StockTransfer = {
      ...transfer,
      status: "IN_TRANSIT",
      shippedAt: new Date().toISOString(),
      lines: updatedLines,
    };
    this.store.updateTransfer(shipped);
    return shipped;
  }

  /**
   * Stage 3: Receive transfer (IN_TRANSIT → RECEIVED).
   * Stock is received at target location preserving EXACT moving-average value shipped.
   */
  receiveTransfer(businessId: string, transferId: string, receiveDate?: BusinessDate): StockTransfer {
    const transfer = this.store.getTransfer(businessId, transferId);
    if (!transfer) throw domainError("NOT_FOUND", `Transfer ${transferId} not found`);
    if (transfer.status !== "IN_TRANSIT") {
      throw domainError("INVALID_STATE_TRANSITION", `Transfer ${transferId} is not IN_TRANSIT (found ${transfer.status})`);
    }

    const effectiveReceiveDate = receiveDate ?? transfer.transferDate;
    const updatedLines: StockTransferLine[] = [];

    for (const line of transfer.lines) {
      const totalCost = line.totalValue ?? Money.zero();
      this.receive(
        businessId,
        line.itemId,
        transfer.targetLocationId,
        line.quantity,
        totalCost,
        { kind: "TRANSFER_IN", id: transfer.id, action: `receive:${line.id}` },
        effectiveReceiveDate,
        `Transfer ${transfer.transferNumber} received`,
        { batchId: line.batchId, transferId: transfer.id },
      );

      updatedLines.push({
        ...line,
        receivedQuantity: line.quantity,
      });
    }

    const received: StockTransfer = {
      ...transfer,
      status: "RECEIVED",
      receivedAt: new Date().toISOString(),
      lines: updatedLines,
    };
    this.store.updateTransfer(received);
    return received;
  }

  /**
   * Cancel transfer:
   * - If DRAFT: mark CANCELLED.
   * - If IN_TRANSIT: return stock back to source location at shipped value and mark CANCELLED.
   */
  cancelTransfer(businessId: string, transferId: string, reason?: string): StockTransfer {
    const transfer = this.store.getTransfer(businessId, transferId);
    if (!transfer) throw domainError("NOT_FOUND", `Transfer ${transferId} not found`);
    if (transfer.status === "RECEIVED" || transfer.status === "CANCELLED") {
      throw domainError("INVALID_STATE_TRANSITION", `Transfer ${transferId} is already ${transfer.status}`);
    }

    if (transfer.status === "IN_TRANSIT") {
      // Revert stock back to source location
      const today = new Date().toISOString().slice(0, 10);
      const cancellationDate = today < transfer.transferDate ? transfer.transferDate : today;
      for (const line of transfer.lines) {
        if (line.totalValue) {
          this.receive(
            businessId,
            line.itemId,
            transfer.sourceLocationId,
            line.quantity,
            line.totalValue,
            { kind: "TRANSFER_IN", id: transfer.id, action: `revert:${line.id}` },
            cancellationDate,
            `Revert cancelled transfer ${transfer.transferNumber}`,
            { batchId: line.batchId, transferId: transfer.id },
          );
        }
      }
    }

    const cancelled: StockTransfer = {
      ...transfer,
      status: "CANCELLED",
      notes: [transfer.notes, reason ? `Cancelled: ${reason}` : undefined].filter(Boolean).join(" | "),
    };
    this.store.updateTransfer(cancelled);
    return cancelled;
  }

  // ---- queries & helpers ---------------------------------------------------
  costing(businessId: string, itemId: string, locationId: string): CostingRecord {
    const existing = this.store.getCosting(businessId, itemId, locationId);
    if (existing) return existing;
    return {
      businessId,
      itemId,
      locationId,
      quantity: Decimal.zero(),
      totalValue: Money.zero(),
      updatedAt: "0000-00-00",
    };
  }

  batchCosting(businessId: string, itemId: string, locationId: string, batchId: string): BatchCostingRecord {
    const existing = this.store.getBatchCosting(businessId, itemId, locationId, batchId);
    if (existing) return existing;
    return {
      businessId,
      itemId,
      locationId,
      batchId,
      quantity: Decimal.zero(),
      totalValue: Money.zero(),
      updatedAt: "0000-00-00",
    };
  }

  private averageCost(current: CostingRecord): Money | undefined {
    if (current.quantity.isZero()) return undefined;
    return Money.fromPaise(
      roundHalfUpDiv(current.totalValue.paise * 1_000_000n, current.quantity.unscaled),
    );
  }

  private assertNotBackdated(
    businessId: string,
    itemId: string,
    locationId: string,
    businessDate: BusinessDate,
  ): void {
    const latest = this.store
      .listMovements(businessId)
      .filter((m) => m.itemId === itemId && m.locationId === locationId)
      .reduce<BusinessDate | undefined>(
        (max, movement) => (max === undefined || movement.businessDate > max ? movement.businessDate : max),
        undefined,
      );
    if (latest && businessDate < latest) {
      throw domainError(
        "VALIDATION_ERROR",
        `Stock movement dated ${businessDate} would precede the latest movement ${latest} for item ${itemId}; post a current-period correction instead`,
      );
    }
  }

  private ensureLocation(businessId: string, locationId: string): void {
    const location = this.store.getLocation(businessId, locationId);
    if (!location || !location.active) {
      throw domainError("NOT_FOUND", `Location ${locationId} not found or inactive`);
    }
  }

  private ensureCosting(
    businessId: string,
    itemId: string,
    locationId: string,
    businessDate: BusinessDate,
  ): CostingRecord {
    const existing = this.store.getCosting(businessId, itemId, locationId);
    if (existing) return existing;
    const fresh: CostingRecord = {
      businessId,
      itemId,
      locationId,
      quantity: Decimal.zero(),
      totalValue: Money.zero(),
      updatedAt: businessDate,
    };
    this.store.upsertCosting(fresh);
    return fresh;
  }

  private ensureBatchCosting(
    businessId: string,
    itemId: string,
    locationId: string,
    batchId: string,
    businessDate: BusinessDate,
  ): BatchCostingRecord {
    const existing = this.store.getBatchCosting(businessId, itemId, locationId, batchId);
    if (existing) return existing;
    const fresh: BatchCostingRecord = {
      businessId,
      itemId,
      locationId,
      batchId,
      quantity: Decimal.zero(),
      totalValue: Money.zero(),
      updatedAt: businessDate,
    };
    this.store.upsertBatchCosting(fresh);
    return fresh;
  }
}
