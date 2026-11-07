import { domainError, validationError } from "../errors.js";
import { newId } from "../ids.js";
import type { CatalogueStore } from "./store.js";
import type { Item, TaxCategory } from "./types.js";

export class CatalogueService {
  constructor(private readonly store: CatalogueStore) {}

  createItem(input: {
    businessId: string;
    sku: string;
    name: string;
    hsn: string;
    baseUnit: string;
    taxCategoryId: string;
    reorderLevel?: number;
  }): Item {
    if (!input.sku.trim()) throw validationError("sku", "SKU is required");
    if (!input.hsn.trim()) throw validationError("hsn", "HSN/SAC is required");
    if (input.reorderLevel !== undefined && (!Number.isFinite(input.reorderLevel) || input.reorderLevel < 0)) {
      throw validationError("reorderLevel", "Reorder level must be a non-negative number");
    }
    const taxCategory = this.store.getTaxCategory(input.businessId, input.taxCategoryId);
    if (!taxCategory) throw validationError("taxCategoryId", "Tax category does not exist");
    if (this.store.findItemBySku(input.businessId, input.sku.trim())) {
      throw domainError("VALIDATION_ERROR", `SKU ${input.sku} already exists`);
    }
    const item: Item = {
      id: newId("itm"),
      businessId: input.businessId,
      sku: input.sku.trim(),
      name: input.name.trim(),
      hsn: input.hsn.trim(),
      baseUnit: input.baseUnit.trim() || "NOS",
      taxCategoryId: input.taxCategoryId,
      reorderLevel: input.reorderLevel ?? 0,
      active: true,
      version: 1,
    };
    this.store.insertItem(item);
    return item;
  }

  createTaxCategory(businessId: string, name: string): TaxCategory {
    const category: TaxCategory = { id: newId("txc"), businessId, name };
    this.store.insertTaxCategory(category);
    return category;
  }

  getItem(businessId: string, id: string): Item {
    const item = this.store.getItem(businessId, id);
    if (!item) throw domainError("NOT_FOUND", `Item ${id} not found`);
    return item;
  }
}
