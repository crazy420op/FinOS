import { inventoryOptions, readInventory, mutateInventory } from "../_shared";
export const GET = (request: Request) => readInventory(request,"transfers");
export const POST = (request: Request) => mutateInventory(request,"transfer.create");
export const OPTIONS = inventoryOptions;
