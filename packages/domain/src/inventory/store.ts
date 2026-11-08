import type { BusinessId, ItemId } from "../ids.js";
import type {
  Batch,
  BatchCostingRecord,
  CostingRecord,
  ReservationStatus,
  StockLocation,
  StockMovement,
  StockMovementSource,
  StockReservation,
  StockTransfer,
} from "./types.js";

export interface InventoryStore {
  listLocations(businessId: BusinessId): StockLocation[];
  getLocation(businessId: BusinessId, id: string): StockLocation | undefined;
  getDefaultLocation(businessId: BusinessId): StockLocation | undefined;
  insertLocation(location: StockLocation): void;
  updateLocation(location: StockLocation): void;

  getCosting(businessId: BusinessId, itemId: ItemId, locationId: string): CostingRecord | undefined;
  listCosting(businessId: BusinessId): CostingRecord[];
  upsertCosting(record: CostingRecord): void;

  getBatch(businessId: BusinessId, id: string): Batch | undefined;
  findBatchByNumber(businessId: BusinessId, itemId: ItemId, batchNumber: string): Batch | undefined;
  listBatches(businessId: BusinessId, itemId?: ItemId): Batch[];
  insertBatch(batch: Batch): void;
  updateBatch(batch: Batch): void;

  getBatchCosting(businessId: BusinessId, itemId: ItemId, locationId: string, batchId: string): BatchCostingRecord | undefined;
  listBatchCostings(businessId: BusinessId, filter?: { itemId?: ItemId; locationId?: string; batchId?: string }): BatchCostingRecord[];
  upsertBatchCosting(record: BatchCostingRecord): void;

  getReservation(businessId: BusinessId, id: string): StockReservation | undefined;
  listReservations(businessId: BusinessId, filter?: { itemId?: ItemId; locationId?: string; status?: ReservationStatus }): StockReservation[];
  insertReservation(reservation: StockReservation): void;
  updateReservation(reservation: StockReservation): void;

  getTransfer(businessId: BusinessId, id: string): StockTransfer | undefined;
  listTransfers(businessId: BusinessId): StockTransfer[];
  insertTransfer(transfer: StockTransfer): void;
  updateTransfer(transfer: StockTransfer): void;

  listMovements(businessId: BusinessId): StockMovement[];
  hasMovementSource(businessId: BusinessId, source: StockMovementSource): boolean;
  insertMovement(movement: StockMovement): void;
}
