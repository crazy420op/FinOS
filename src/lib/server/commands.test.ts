import { describe, expect, it } from "vitest";
import { decimal, expectedVersion, InputError, money, requestHash, requiredString } from "./commands";

describe("command input boundaries", () => {
  it("excludes only top-level concurrency metadata from idempotency identity", () => {
    expect(requestHash({ amount: "10.00", version: "1" })).toBe(requestHash({ amount: "10.00", version: "2" }));
    expect(requestHash({ amount: "11.00", version: "1" })).not.toBe(requestHash({ amount: "10.00", version: "1" }));
    expect(requestHash({ document: { version: "1" } })).not.toBe(requestHash({ document: { version: "2" } }));
  });

  it("reports malformed versions as deliberate input errors", () => {
    expect(() => expectedVersion(new Request("http://localhost", { headers: { "x-workspace-version": "not-an-integer" } }))).toThrow(InputError);
  });

  it("keeps invalid money and quantities in the safe validation error category", () => {
    expect(() => money("1.999")).toThrow(InputError);
    expect(() => decimal("invalid")).toThrow(InputError);
    expect(() => requiredString(null as unknown as Record<string, unknown>, "description")).toThrow(InputError);
  });
});
