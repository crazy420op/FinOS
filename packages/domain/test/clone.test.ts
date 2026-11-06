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
});
