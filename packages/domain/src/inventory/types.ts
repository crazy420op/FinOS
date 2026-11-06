import type { BusinessDate } from "../dates.js";
import type { BusinessId, ItemId } from "../ids.js";
import type { Decimal, Money } from "../money/index.js";

export interface StockLocation {
  id: string;
  businessId: BusinessId;
  name: string;
  active: boolean;
}

export interface CostingRecord {
  businessId: BusinessId;
  itemId: ItemId;
  locationId: string;
  quantity: Decimal; // non-negative, scale 6
  totalValue: Money; // non-negative paise
  updatedAt: BusinessDate;
}

export interface StockMovementSource {
  kind:
    | "PURCHASE_RECEIPT"
    | "PURCHASE_RETURN"
    | "SALE_ISSUE"
    | "SALES_RETURN"
    | "STOCK_ADJUSTMENT"
    | "OPENING_STOCK";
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
}
