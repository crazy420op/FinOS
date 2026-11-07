import type { BusinessDate } from "../dates.js";
import { domainError } from "../errors.js";
import { newId } from "../ids.js";
import { Decimal, Money, roundHalfUpDiv } from "../money/index.js";
import type { InventoryStore } from "./store.js";
import type { CostingRecord, StockLocation, StockMovementSource } from "./types.js";

export class InventoryService {
  constructor(private readonly store: InventoryStore) {}

  createLocation(businessId: string, name: string): StockLocation {
    const location: StockLocation = { id: newId("loc"), businessId, name, active: true };
    this.store.insertLocation(location);
    return location;
  }

  /**
   * Receive stock (purchase/opening/return). `totalCost` is the total value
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
  ): { movementId: string; costing: CostingRecord } {
    if (!quantity.greaterThan(Decimal.zero())) {
      throw domainError("VALIDATION_ERROR", "Received quantity must be positive");
    }
    if (totalCost.isNegative()) throw domainError("VALIDATION_ERROR", "Received cost cannot be negative");
    this.ensureLocation(businessId, locationId);
    this.assertNotBackdated(businessId, itemId, locationId, businessDate);
    if (this.store.hasMovementSource(businessId, source)) {
      throw domainError("DUPLICATE_POSTING", `Stock source ${source.kind}/${source.id} action "${source.action}" already applied`);
    }
    const current = this.ensureCosting(businessId, itemId, locationId, businessDate);
    const next: CostingRecord = {
      ...current,
      quantity: current.quantity.add(quantity),
      totalValue: current.totalValue.add(totalCost),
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
    });
    this.store.upsertCosting(next);
    return { movementId: source.id, costing: next };
  }

  /**
   * Issue stock for a sale, returning COGS using moving weighted-average cost.
   * Blocks negative stock.
   */
  issue(
    businessId: string,
    itemId: string,
    locationId: string,
    quantity: Decimal,
    source: StockMovementSource,
    businessDate: BusinessDate,
  ): { movementId: string; cogs: Money; costing: CostingRecord } {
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
    const cogsPaise = roundHalfUpDiv(
      current.totalValue.paise * quantity.unscaled,
      current.quantity.unscaled,
    );
    const cogs = Money.fromPaise(cogsPaise);
    const remainingQuantity = current.quantity.sub(quantity);
    // Rounding residue is explicit: a zero quantity always carries zero value.
    const next: CostingRecord = {
      ...current,
      quantity: remainingQuantity,
      totalValue: remainingQuantity.isZero() ? Money.zero() : current.totalValue.sub(cogs),
      updatedAt: businessDate,
    };
    this.store.insertMovement({
      id: newId("stk"),
      businessId,
      itemId,
      locationId,
      quantity: quantity.negate(),
      value: cogs.negate(),
      source,
      businessDate,
    });
    this.store.upsertCosting(next);
    return { movementId: source.id, cogs, costing: next };
  }

  /**
   * Remove stock at a known original cost (a purchase return). The credited
   * value cannot exceed the value currently held for the item; any difference
   * is reported so the caller can post it to the cost variance line instead of
   * leaving a negative inventory balance. Residual value at zero quantity is
   * always cleared.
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
    const remainingQuantity = current.quantity.sub(quantity);
    // The value that actually leaves the costing row is the credited amount,
    // except that the last unit also carries out any residual book value so
    // inventory GL and the costing row cannot diverge.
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
    });
    this.store.upsertCosting(next);
    return {
      movementId: source.id,
      cogs: credited,
      costing: next,
      costDifference: originalCost.sub(credited),
    };
  }

  /**
   * Stock count adjustment. Requires an approved reason (the caller gates
   * approval). A positive delta is valued at the supplied unit value (or the
   * current average when stock already exists); a negative delta is costed at
   * current average and can never exceed available stock.
   */
  adjust(
    businessId: string,
    itemId: string,
    locationId: string,
    deltaQuantity: Decimal,
    reason: string,
    businessDate: BusinessDate,
    unitValue?: Money,
    adjustmentId: string = newId("adj"),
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
      const totalValue = Money.fromPaise(
        roundHalfUpDiv(perUnit.paise * deltaQuantity.unscaled, 1_000_000n),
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
      roundHalfUpDiv(average.paise * issued.unscaled, 1_000_000n),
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
    ).costing;
  }

  costing(businessId: string, itemId: string, locationId: string): CostingRecord {
    // Reads must not create a zero-costing row (or emit a change): return the
    // stored record or a transient zero view when no stock has moved yet.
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

  private averageCost(current: CostingRecord): Money | undefined {
    if (current.quantity.isZero()) return undefined;
    return Money.fromPaise(
      roundHalfUpDiv(current.totalValue.paise * 1_000_000n, current.quantity.unscaled),
    );
  }

  /**
   * R1 costing is append-only and cannot be recomputed silently. A movement
   * dated before the latest movement for the same item/location is rejected.
   * Corrections must be posted in the current period with a reviewed reason.
   */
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
}
