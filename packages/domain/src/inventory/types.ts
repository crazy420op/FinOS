import type { BusinessDate } from "../dates.js";
import type { BusinessId, ItemId } from "../ids.js";
import type { Decimal, Money } from "../money/index.js";

export type LocationKind = "WAREHOUSE" | "STORE" | "TRANSIT" | "QUARANTINE" | "OTHER";

export interface StockLocationAddress {
  line1?: string;
  line2?: string;
  city?: string;
  stateCode?: string;
  pincode?: string;
}

export interface StockLocation {
  id: string;
  businessId: BusinessId;
  name: string;
  active: boolean;
  code?: string;
  kind?: LocationKind;
  isDefault?: boolean;
  address?: StockLocationAddress | string;
}

export interface CostingRecord {
  businessId: BusinessId;
  itemId: ItemId;
  locationId: string;
  quantity: Decimal; // non-negative, scale 6
  totalValue: Money; // non-negative paise
  updatedAt: BusinessDate;
}

export type BatchStatus = "ACTIVE" | "EXPIRED" | "QUARANTINED" | "DEPLETED";

export interface Batch {
  id: string;
  businessId: BusinessId;
  itemId: ItemId;
  batchNumber: string;
  manufacturingDate?: BusinessDate;
  expiryDate?: BusinessDate;
  status: BatchStatus;
  attributes?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface BatchCostingRecord {
  businessId: BusinessId;
  itemId: ItemId;
  locationId: string;
  batchId: string;
  quantity: Decimal; // non-negative, scale 6
  totalValue: Money; // non-negative paise
  updatedAt: BusinessDate;
}

export type ReservationStatus = "ACTIVE" | "FULFILLED" | "RELEASED" | "CANCELLED";

export interface StockReservation {
  id: string;
  businessId: BusinessId;
  itemId: ItemId;
  locationId: string;
  batchId?: string;
  quantity: Decimal;
  reservedForType: string; // e.g. "SALES_ORDER" | "INVOICE" | "TRANSFER" | "MANUAL"
  reservedForId: string;
  status: ReservationStatus;
  notes?: string;
  createdAt: string;
  expiresAt?: string;
}

export type TransferStatus = "DRAFT" | "IN_TRANSIT" | "RECEIVED" | "CANCELLED";

export interface StockTransferLine {
  id: string;
  transferId: string;
  itemId: ItemId;
  batchId?: string;
  quantity: Decimal;
  receivedQuantity?: Decimal;
  unitValue?: Money;
  totalValue?: Money;
}

export interface StockTransfer {
  id: string;
  businessId: BusinessId;
  transferNumber: string;
  sourceLocationId: string;
  targetLocationId: string;
  status: TransferStatus;
  transferDate: BusinessDate;
  shippedAt?: string;
  receivedAt?: string;
  notes?: string;
  lines: StockTransferLine[];
  createdAt: string;
}

export interface StockMovementSource {
  kind:
    | "PURCHASE_RECEIPT"
    | "PURCHASE_RETURN"
    | "SALE_ISSUE"
    | "SALES_RETURN"
    | "STOCK_ADJUSTMENT"
    | "OPENING_STOCK"
    | "TRANSFER_OUT"
    | "TRANSFER_IN";
  id: string;
  action: string;
}

export interface StockMovement {
  id: string;
  businessId: BusinessId;
  itemId: ItemId;
  locationId: string;
  /** Positive = received, negative = issued. */
  quantity: Decimal;
  /** Signed value: positive adds inventory value, negative removes (COGS). */
  value: Money;
  source: StockMovementSource;
  businessDate: BusinessDate;
  reason?: string;
  batchId?: string;
  transferId?: string;
}
