import { inventoryOptions, readInventory, mutateInventory } from "../_shared";
export const GET = (request: Request) => readInventory(request,"reservations");
export const POST = (request: Request) => mutateInventory(request,"reservation.create");
export const OPTIONS = inventoryOptions;
