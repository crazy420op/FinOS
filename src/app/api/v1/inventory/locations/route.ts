import { inventoryOptions, readInventory, mutateInventory } from "../_shared";
export const GET = (request: Request) => readInventory(request,"locations");
export const POST = (request: Request) => mutateInventory(request,"location.create");
export const OPTIONS = inventoryOptions;
