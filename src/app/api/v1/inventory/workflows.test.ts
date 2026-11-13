import { beforeEach,describe,expect,it,vi } from "vitest";
import { Decimal,InventoryService,IdempotencyService,Money,systemClock } from "@finos/domain";
import { irnFixture } from "@/lib/server/irnTestFixture";
import { mutateInventory,readInventory } from "./_shared";

const mocks = vi.hoisted(() => ({ auth: vi.fn(),load: vi.fn(),run: vi.fn() }));
vi.mock("../_lib",async original => ({ ...await original<typeof import("../_lib")>(),requireApiOrSession: mocks.auth }));
vi.mock("@/lib/server/workspace",() => ({ loadWorkspace: mocks.load,runCommand: mocks.run }));

let f: ReturnType<typeof irnFixture>;
let source: string, target: string;
beforeEach(() => {
  vi.resetAllMocks(); f = irnFixture();
  const inventory = new InventoryService(f.workspace.store);
  const idempotency = new IdempotencyService({ store: f.workspace.store,clock: systemClock });
  f.workspace.services = { inventory,idempotency } as typeof f.workspace.services;
  source = inventory.createLocation(f.businessId,"Source").id;
  target = inventory.createLocation(f.businessId,"Target").id;
  inventory.receive(f.businessId,f.items[0].id,source,Decimal.fromString("10"),Money.fromRupees("1000"),{ kind: "PURCHASE_RECEIPT",id: "receipt",action: "receive" },"2026-01-01");
  mocks.auth.mockResolvedValue({ businessId: f.businessId });
  mocks.load.mockResolvedValue(f.workspace);
  mocks.run.mockImplementation(async (_business,_version,callback) => ({ result: callback(f.workspace),version: BigInt(1) }));
});
function request(payload: Record<string,unknown>, key = crypto.randomUUID()) {
  return new Request("http://localhost/api/v1/inventory",{ method: "POST",headers: { "content-type": "application/json","idempotency-key": key,"x-workspace-version": "1" },body: JSON.stringify(payload) });
}

describe("inventory operational routes",() => {
  it("requires mutation authentication and rejects malformed boolean values",async () => {
    const response = await mutateInventory(request({ name: "X",isDefault: "false" }),"location.create");
    expect(response.status).toBe(400);
    expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request),"inventory.manage",{ mutation: true });
  });
  it("requires a retry key before running a command",async () => {
    const req = request({ name: "X" }); req.headers.delete("idempotency-key");
    expect((await mutateInventory(req,"location.create")).status).toBe(400);
    expect(mocks.run).not.toHaveBeenCalled();
  });
  it("cannot fulfill a reservation without a stock issue",async () => {
    expect((await mutateInventory(request({ status: "FULFILLED" }),"reservation.status","unknown")).status).toBe(400);
  });
  it("returns explicit integer paise and respects the godown filter",async () => {
    const response = await readInventory(new Request(`http://localhost/stock?locationId=${source}`),"stock");
    expect((await response.json()).data).toEqual([expect.objectContaining({ locationId: source,quantity: "10",valuePaise: 100000,available: "10" })]);
  });
  it("creates, dispatches and receives a value-preserving transfer with safe replay",async () => {
    const create = await mutateInventory(request({ sourceLocationId: source,targetLocationId: target,transferDate: "2026-01-02",lines: [{ itemId: f.items[0].id,quantity: "4" }] }),"transfer.create");
    expect(create.status).toBe(200);
    const id = (await create.json()).data.result.transferId;
    const key = crypto.randomUUID();
    expect((await mutateInventory(request({ shipDate: "2026-01-02" },key),"transfer.ship",id)).status).toBe(200);
    expect((await mutateInventory(request({ shipDate: "2026-01-02" },key),"transfer.ship",id)).status).toBe(200);
    expect((await mutateInventory(request({ receiveDate: "2026-01-01" }),"transfer.receive",id)).status).toBe(400);
    expect((await mutateInventory(request({ receiveDate: "2026-01-03" }),"transfer.receive",id)).status).toBe(200);
    const balances = f.workspace.store.listCosting(f.businessId);
    expect(balances.reduce((total,c) => total+c.totalValue.paise,BigInt(0))).toBe(BigInt(100000));
    expect(balances.find(c => c.locationId === source)?.quantity.toString()).toBe("6");
    expect(balances.find(c => c.locationId === target)?.quantity.toString()).toBe("4");
    expect((await mutateInventory(request({ receiveDate: "2026-01-03" }),"transfer.receive",id)).status).toBe(409);
  });
  it("blocks dispatch in a closed accounting period",async () => {
    const created = f.workspace.services.inventory.createTransfer(f.businessId,{ sourceLocationId: source,targetLocationId: target,transferDate: "2026-01-02",lines: [{ itemId: f.items[0].id,quantity: Decimal.fromString("1") }] });
    vi.spyOn(f.workspace.store,"isPeriodClosed").mockReturnValue(true);
    expect((await mutateInventory(request({ shipDate: "2026-01-03" }),"transfer.ship",created.id)).status).toBe(409);
    expect(f.workspace.store.getTransfer(f.businessId,created.id)?.status).toBe("DRAFT");
  });
  it("prevents a godown holding stock from being deactivated",async () => {
    expect((await mutateInventory(request({ active: false }),"location.update",source)).status).toBe(400);
    expect(f.workspace.store.getLocation(f.businessId,source)?.active).toBe(true);
  });
});
