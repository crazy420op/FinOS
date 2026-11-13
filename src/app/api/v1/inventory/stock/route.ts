import { inventoryOptions, readInventory } from "../_shared";
export const GET = (request: Request) => readInventory(request,"stock");
export const OPTIONS = inventoryOptions;
