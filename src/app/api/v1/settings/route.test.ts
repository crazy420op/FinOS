import { beforeEach, describe, expect, it, vi } from "vitest";
import { PUT } from "./route";

const db = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn(), connect: vi.fn(), invalidate: vi.fn() }));
vi.mock("../_lib", async importOriginal => ({ ...await importOriginal<typeof import("../_lib")>(), requireApiOrSession: async () => ({ businessId: "test-business" }) }));
vi.mock("@/lib/server/authDb", () => ({ authPool: () => ({ connect: db.connect }) }));
vi.mock("@/lib/server/workspace", () => ({ invalidateWorkspace: db.invalidate }));

beforeEach(() => {
  vi.resetAllMocks();
  db.connect.mockResolvedValue({ query: db.query, release: db.release });
  db.query.mockResolvedValue({ rows: [{ version: "7" }] });
});

const request = (business: Record<string, unknown>) => new Request("http://localhost/api/v1/settings", { method: "PUT", body: JSON.stringify({ business }) });

describe("business tax profile settings", () => {
  it("rejects a place of supply without a GST state prefix before opening a transaction", async () => {
    const response = await PUT(request({ placeOfSupply: "Maharashtra" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining("placeOfSupply") } });
    expect(db.connect).not.toHaveBeenCalled();
  });

  it("versions profile changes in the same transaction and returns the version", async () => {
    const response = await PUT(request({ placeOfSupply: "27-Maharashtra" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { saved: true }, meta: { version: "7" } });
    const sql = db.query.mock.calls.map(call => String(call[0]));
    expect(sql[0]).toBe("BEGIN");
    const versionWrite = sql.findIndex(query => query.includes("business_state") && query.includes("RETURNING version"));
    expect(versionWrite).toBeGreaterThan(0);
    expect(versionWrite).toBeLessThan(sql.findIndex(query => query.includes("UPDATE finos.businesses")));
    expect(sql.at(-1)).toBe("COMMIT");
    expect(db.invalidate).toHaveBeenCalledWith("test-business");
  });
});
