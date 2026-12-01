import { describe, expect, it } from "vitest";
import { Decimal, roundHalfUpDiv } from "../src/money/decimal.js";
import {
  accountingPeriodOf,
  financialYearOf,
  isValidBusinessDate,
  kolkataToday,
  parseBusinessDate,
} from "../src/dates.js";

describe("Decimal rounding", () => {
  it("HALF_UP rounds odd divisors at the true midpoint", () => {
    // 1/3 = 0.333… and 2/5 = 0.4 are below the midpoint; 2/3 and 3/5 are above.
    expect(roundHalfUpDiv(1n, 3n)).toBe(0n);
    expect(roundHalfUpDiv(2n, 3n)).toBe(1n);
    expect(roundHalfUpDiv(2n, 5n)).toBe(0n);
    expect(roundHalfUpDiv(3n, 5n)).toBe(1n);
    // An exact .5 still rounds away from zero.
    expect(roundHalfUpDiv(1n, 2n)).toBe(1n);

    expect(Decimal.of(1n, 0).div(Decimal.of(3n, 0), 0).toString()).toBe("0");
    expect(Decimal.of(2n, 0).div(Decimal.of(5n, 0), 0).toString()).toBe("0");
    expect(Decimal.of(3n, 0).div(Decimal.of(5n, 0), 0).toString()).toBe("1");
    expect(Decimal.of(3n, 0).div(Decimal.of(2n, 0), 0).toString()).toBe("2");
  });

  it("HALF_EVEN still uses the nearest even integer at ties", () => {
    expect(Decimal.of(25n, 1).round(0, "HALF_EVEN").toString()).toBe("2");
    expect(Decimal.of(35n, 1).round(0, "HALF_EVEN").toString()).toBe("4");
    expect(Decimal.of(15n, 1).div(Decimal.of(1n, 0), 0, "HALF_EVEN").toString()).toBe("2");
  });

  it("divides correctly when the target scale is coarser than the operands", () => {
    // 0.5 / 2 = 0.25 → 0 at scale 0, not 30.
    expect(Decimal.of(5n, 1).div(Decimal.of(2n, 0), 0).toString()).toBe("0");
    expect(Decimal.of(15n, 1).div(Decimal.of(1n, 0), 0).toString()).toBe("2");
    expect(Decimal.of(-15n, 1).div(Decimal.of(1n, 0), 0).toString()).toBe("-2");
    // Positive shifts keep working.
    expect(Decimal.of(1n, 0).div(Decimal.of(4n, 0), 2).toString()).toBe("0.25");
  });
});

describe("parseBusinessDate calendar validation", () => {
  it("rejects dates that do not exist", () => {
    for (const value of [
      "2026-02-31",
      "2026-04-31",
      "2025-02-29",
      "1900-02-29",
      "2026-13-01",
      "2026-00-10",
      "2026-01-00",
      "0000-01-01",
    ]) {
      expect(() => parseBusinessDate(value)).toThrow(/Invalid business date/);
      expect(isValidBusinessDate(value)).toBe(false);
    }
  });

  it("accepts real calendar dates including leap days", () => {
    for (const value of ["2024-02-29", "2000-02-29", "2026-01-31", "2026-12-31", "0001-01-01"]) {
      expect(isValidBusinessDate(value)).toBe(true);
      expect(parseBusinessDate(value)).toMatchObject({
        year: Number(value.slice(0, 4)),
        month: Number(value.slice(5, 7)),
        day: Number(value.slice(8, 10)),
      });
    }
  });
});

describe("kolkataToday and fiscal-year boundaries", () => {
  it.each([
    {
      instant: "2026-03-31T18:29:59.999Z",
      date: "2026-03-31",
      period: "2026-03",
      fy: { start: "2025-04-01", end: "2026-03-31", label: "FY25-26" },
    },
    {
      instant: "2026-03-31T18:30:00.000Z",
      date: "2026-04-01",
      period: "2026-04",
      fy: { start: "2026-04-01", end: "2027-03-31", label: "FY26-27" },
    },
    {
      instant: "2026-03-31T19:00:00.000Z",
      date: "2026-04-01",
      period: "2026-04",
      fy: { start: "2026-04-01", end: "2027-03-31", label: "FY26-27" },
    },
    {
      instant: "2026-10-31T18:29:59.999Z",
      date: "2026-10-31",
      period: "2026-10",
      fy: { start: "2026-04-01", end: "2027-03-31", label: "FY26-27" },
    },
    {
      instant: "2026-10-31T18:30:00.000Z",
      date: "2026-11-01",
      period: "2026-11",
      fy: { start: "2026-04-01", end: "2027-03-31", label: "FY26-27" },
    },
    {
      instant: "2026-12-31T18:29:59.999Z",
      date: "2026-12-31",
      period: "2026-12",
      fy: { start: "2026-04-01", end: "2027-03-31", label: "FY26-27" },
    },
    {
      instant: "2026-12-31T18:30:00.000Z",
      date: "2027-01-01",
      period: "2027-01",
      fy: { start: "2026-04-01", end: "2027-03-31", label: "FY26-27" },
    },
  ])("maps $instant to Kolkata business date $date ($fy.label)", ({ instant, date, period, fy }) => {
    const businessDate = kolkataToday(new Date(instant));
    expect(businessDate).toBe(date);
    expect(accountingPeriodOf(businessDate)).toBe(period);
    expect(financialYearOf(businessDate)).toEqual(fy);
  });

  it("rejects invalid Date instances", () => {
    expect(() => kolkataToday(new Date("invalid"))).toThrow(RangeError);
  });
});
