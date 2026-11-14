import { describe, expect, it } from "vitest";
import { deepClone } from "../src/store/clone.js";
import { Money } from "../src/money/money.js";
import { Decimal } from "../src/money/decimal.js";

describe("deepClone", () => {
  it("preserves Money and Decimal methods", () => {
    const cloned = deepClone({
      amount: Money.fromRupees("11800.00"),
      rate: Decimal.fromString("0.18"),
    });
    expect(cloned.amount.sub(Money.fromRupees("800.00")).toString()).toBe("11000.00");
    expect(cloned.rate.toString()).toBe("0.18");
  });

  it("restores prototypes for values created by another bundle copy of the classes", () => {
    // A different module instance produces a structurally identical plain
    // object; `instanceof` would fail here and strip arithmetic methods.
    const foreignMoney = { paise: 330400n } as unknown as Money;
    const foreignDecimal = { unscaled: 18n, scale: 2 } as unknown as Decimal;
    const cloned = deepClone({ amount: foreignMoney, rate: foreignDecimal });

    expect(cloned.amount).toBeInstanceOf(Money);
    expect(cloned.amount.add(Money.fromRupees("1.00")).toString()).toBe("3305.00");
    expect(cloned.rate).toBeInstanceOf(Decimal);
    expect(cloned.rate.toFixed(2)).toBe("0.18");
  });

  it("keeps ordinary records and nested arrays intact", () => {
    const cloned = deepClone({ lines: [{ quantity: 2n }], note: "ok" });
    expect(cloned).toEqual({ lines: [{ quantity: 2n }], note: "ok" });
  });


  it("detaches Date, Map and Set contents, including object keys", () => {
    const date = new Date("2026-04-01T06:00:00.000Z");
    const mapKey = { id: "key-1" };
    const mapValue = { amount: Money.fromRupees("10.00") };
    const setValue = { code: "CGST" };
    const original = { date, byKey: new Map([[mapKey, mapValue]]), tags: new Set([setValue]) };

    const cloned = deepClone(original);

    expect(cloned.date).toBeInstanceOf(Date);
    expect(cloned.date).not.toBe(date);
    expect(cloned.byKey).toBeInstanceOf(Map);
    expect(cloned.byKey).not.toBe(original.byKey);
    expect(cloned.tags).toBeInstanceOf(Set);
    expect(cloned.tags).not.toBe(original.tags);
    expect([...cloned.tags][0]).not.toBe(setValue);

    const [clonedKey, clonedValue] = [...cloned.byKey.entries()][0]!;
    expect(clonedKey).not.toBe(mapKey);
    expect(clonedKey).toEqual(mapKey);
    expect(clonedValue).not.toBe(mapValue);
    expect(clonedValue!.amount).not.toBe(mapValue.amount);
    expect(clonedValue!.amount).toBeInstanceOf(Money);

    date.setUTCFullYear(2030);
    mapKey.id = "key-2";
    mapValue.amount = Money.fromRupees("999.00");
    setValue.code = "IGST";
    expect(cloned.date.toISOString()).toBe("2026-04-01T06:00:00.000Z");
    expect([...cloned.byKey.keys()][0]).toEqual({ id: "key-1" });
    expect(clonedValue!.amount.toString()).toBe("10.00");
    expect([...cloned.tags][0]).toEqual({ code: "CGST" });
  });
});
