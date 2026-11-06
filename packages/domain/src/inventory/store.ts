import type { BusinessId, ItemId } from "../ids.js";
import type { CostingRecord, StockLocation, StockMovement, StockMovementSource } from "./types.js";

export interface InventoryStore {
  listLocations(businessId: BusinessId): StockLocation[];
  getLocation(businessId: BusinessId, id: string): StockLocation | undefined;
  insertLocation(location: StockLocation): void;

  getCosting(businessId: BusinessId, itemId: ItemId, locationId: string): CostingRecord | undefined;
  listCosting(businessId: BusinessId): CostingRecord[];
  upsertCosting(record: CostingRecord): void;

  listMovements(businessId: BusinessId): StockMovement[];
  hasMovementSource(businessId: BusinessId, source: StockMovementSource): boolean;
  insertMovement(movement: StockMovement): void;
}
