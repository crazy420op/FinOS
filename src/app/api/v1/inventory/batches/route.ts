import { inventoryOptions, readInventory, mutateInventory } from "../_shared";
export const GET = (request: Request) => readInventory(request,"batches");
export const POST = (request: Request) => mutateInventory(request,"batch.create");
export const OPTIONS = inventoryOptions;
