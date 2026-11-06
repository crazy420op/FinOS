import type { BusinessId, ItemId } from "../ids.js";
import type { Item, TaxCategory, UnitConversion } from "./types.js";

export interface CatalogueStore {
  listItems(businessId: BusinessId): Item[];
  getItem(businessId: BusinessId, id: ItemId): Item | undefined;
  findItemBySku(businessId: BusinessId, sku: string): Item | undefined;
  insertItem(item: Item): void;
  updateItem(item: Item, expectedVersion: number): void;

  listTaxCategories(businessId: BusinessId): TaxCategory[];
  getTaxCategory(businessId: BusinessId, id: string): TaxCategory | undefined;
  insertTaxCategory(category: TaxCategory): void;

  listUnitConversions(businessId: BusinessId, itemId: ItemId): UnitConversion[];
  insertUnitConversion(conversion: UnitConversion): void;
}
