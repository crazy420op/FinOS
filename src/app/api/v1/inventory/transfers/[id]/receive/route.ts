import { inventoryOptions, mutateInventory } from "../../../_shared";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) { return mutateInventory(request,"transfer.receive",(await context.params).id); }
export const OPTIONS = inventoryOptions;
