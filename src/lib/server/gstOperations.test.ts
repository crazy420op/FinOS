import { describe, expect, it, vi } from "vitest";
import type { Db } from "@finos/database";
import { buildIrnRequest, canonicalHash, executeIrnGeneration } from "./gstOperations";
import { irnFixture } from "./irnTestFixture";

describe("IRN provider boundary", () => {
  it("maps a real UI snapshot to rupees, quantity, percentage and catalogue fields", () => {
    const f = irnFixture();
    const payload = buildIrnRequest(f.inv, f.party, f.business, f.items, { seller: { address: f.profile.address, city: f.profile.city, stateCode: "27" }, buyer: f.workspace.store.listParties(f.businessId)[0].addresses[0] });
    expect(payload.totalValue).toBe(1180);
    expect(payload.items[0]).toMatchObject({ quantity: 2, unitPrice: 500, taxableAmount: 1000, taxRate: 18, cgstAmount: 90, sgstAmount: 90, productName: "Catalogue widget", unit: "NOS" });
    expect(payload.supplierAddress).toBe("7 Industrial Road");
  });
  it("hashes all exact provider fields independently of key insertion order", () => {
    expect(canonicalHash({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalHash({ a: { c: 3, d: 2 }, b: 1 }));
    expect(canonicalHash({ address: "one" })).not.toBe(canonicalHash({ address: "two" }));
  });
  it("fails closed on database errors before provider dispatch", async () => {
    const f = irnFixture();
    const generateIrn = vi.fn();
    const db = { withBusiness: vi.fn().mockRejectedValue(new Error("database unavailable")) } as unknown as Db;
    await expect(executeIrnGeneration(f.context, f.workspace, f.inv, f.party, f.business, f.items, { db, environment: "LIVE", providerAdapter: { name: "NIC", generateIrn } })).rejects.toThrow();
    expect(generateIrn).not.toHaveBeenCalled();
  });
});
