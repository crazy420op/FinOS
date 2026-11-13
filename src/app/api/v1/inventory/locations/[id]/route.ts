import { inventoryOptions, readInventory, mutateInventory } from "../../_shared";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) { return readInventory(request,"locations",(await context.params).id); }
export async function PATCH(request: Request, context: Context) { return mutateInventory(request,"location.update",(await context.params).id); }
export const OPTIONS = inventoryOptions;
export const POST = PATCH;
