import type { Decimal } from "../money/index.js";
import type { BusinessId, ItemId } from "../ids.js";

export interface Item {
  id: ItemId;
  businessId: BusinessId;
  sku: string;
  name: string;
  /** HSN code for goods or SAC for services. */
  hsn: string;
  baseUnit: string;
  taxCategoryId: string;
  /** Stock threshold at or below which the item is flagged for reorder. */
  reorderLevel: number;
  active: boolean;
  version: number;
}

export interface TaxCategory {
  id: string;
  businessId: BusinessId;
  name: string;
}

export interface UnitConversion {
  businessId: BusinessId;
  itemId: ItemId;
  fromUnit: string;
  toUnit: string;
  /** factor such that quantity_in_toUnit = quantity_in_fromUnit * factor. */
  factor: Decimal;
}
