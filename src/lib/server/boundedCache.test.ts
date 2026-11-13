import { describe, expect, it } from "vitest";
import { BoundedCache } from "./boundedCache";

describe("resident workspace limits", () => {
  it("evicts the least recently used tenant, retaining active tenants", () => {
    const cache = new BoundedCache<string, number>(2, 1000);
    cache.set("a", 1); cache.set("b", 2);
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
  });
  it("expires idle data and refreshes access time", () => {
    let now = 0;
    const cache = new BoundedCache<string, number>(2, 100, () => now);
    cache.set("a", 1); cache.set("b", 2);
    now = 50; expect(cache.get("a")).toBe(1);
    now = 100; expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    now = 200; expect(cache.get("a")).toBeUndefined();
  });
});
