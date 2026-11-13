import { inventoryOptions, readInventory } from "../_shared";
export const GET = (request: Request) => readInventory(request,"movements");
export const OPTIONS = inventoryOptions;
