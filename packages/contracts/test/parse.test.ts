import { describe, expect, it } from "vitest";
import { parseMoney, parseDecimal, serializePaise } from "../src/parse.js";

describe("contracts boundary parsers", () => {
  it("parses and serialises money without floating point", () => {
    expect(parseMoney("11800.00")).toEqual({ paise: 1180000n });
    expect(parseMoney("-0.01")).toEqual({ paise: -1n });
    expect(serializePaise(1180000n)).toBe("11800.00");
    expect(serializePaise(-1n)).toBe("-0.01");
  });

  it("parses decimals at scale 6", () => {
    expect(parseDecimal("0.09")).toEqual({ unscaled: 90000n, scale: 6 });
    expect(parseDecimal("10")).toEqual({ unscaled: 10000000n, scale: 6 });
  });

  it("rejects values that exceed scale", () => {
    expect(() => parseMoney("1.999")).toThrow();
    expect(() => parseDecimal("0.0000001")).toThrow();
  });
});
