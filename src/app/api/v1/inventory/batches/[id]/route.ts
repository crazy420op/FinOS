import { inventoryOptions, mutateInventory } from "../../_shared";
type Context = { params: Promise<{ id: string }> };
export async function PATCH(request: Request, context: Context) { return mutateInventory(request,"batch.status",(await context.params).id); }
export const OPTIONS = inventoryOptions;
export const POST = PATCH;
