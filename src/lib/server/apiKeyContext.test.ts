import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("./authDb", () => ({ authPool: () => ({ query }) }));
import { authenticateApiKey } from "./auth";
beforeEach(() => {
  query.mockReset().mockResolvedValueOnce({ rows: [{ id: "key-one", business_id: "business-one", key_hash: createHash("sha256").update("synthetic-test-key").digest("hex"), permissions: ["jobs.process"] }] }).mockResolvedValue({ rows: [] });
});
it("rejects an API key paired with another business before recording use", async () => {
  await expect(authenticateApiKey(new Request("https://app.test", { headers: { "x-api-key": "synthetic-test-key", "x-business-id": "business-two" } }), "jobs.process")).rejects.toMatchObject({ status: 403 });
  expect(query).toHaveBeenCalledTimes(1);
});
it("accepts matching key/business context with only worker scope", async () => {
  await expect(authenticateApiKey(new Request("https://app.test", { headers: { "x-api-key": "synthetic-test-key", "x-business-id": "business-one" } }), "jobs.process")).resolves.toEqual({ businessId: "business-one", keyId: "key-one" });
});

it("accepts canonical-equivalent business context casing", async () => {
  await expect(authenticateApiKey(new Request("https://app.test", { headers: { "x-api-key": "synthetic-test-key", "x-business-id": "BUSINESS-ONE" } }), "jobs.process")).resolves.toMatchObject({ businessId: "business-one" });
});
