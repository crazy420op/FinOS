import { describe, expect, it } from "vitest";
import { formatChartAxisINR } from "./chartHelpers";

describe("formatChartAxisINR", () => {
  it("keeps fractional ticks distinct, including fractions of a paise", () => {
    expect([0, 0.1, 0.2, 0.5].map(formatChartAxisINR)).toEqual(["₹0", "₹0.1", "₹0.2", "₹0.5"]);
    expect(formatChartAxisINR(0.0025)).toBe("₹0.0025");
    expect(formatChartAxisINR("0.0075")).toBe("₹0.0075");
    expect(formatChartAxisINR(-0.25)).toBe("-₹0.25");
    expect(formatChartAxisINR(0.00001)).toBe("₹0.00001");
  });

  it("preserves compact formatting for whole rupees and larger amounts", () => {
    expect([1, 12.5, 999, 1000, 100000, 10000000, -1000].map(formatChartAxisINR))
      .toEqual(["₹1", "₹13", "₹999", "₹1.0K", "₹1.00 L", "₹1.00 Cr", "-₹1.0K"]);
    // Do not round across a compact-unit boundary before formatting.
    expect(formatChartAxisINR(999.999)).toBe("₹1000");
  });

  it("retains the invalid-input fallback", () => {
    expect([NaN, Infinity, "invalid", ""].map(formatChartAxisINR)).toEqual(["₹0", "₹0", "₹0", "₹0"]);
  });
});
