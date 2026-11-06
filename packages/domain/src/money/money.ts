/**
 * Money is an integer number of paise carried as a bigint. It is the only
 * currency representation used for anything posted to the INR ledger.
 * It serialises to a decimal string (never a JSON number) to avoid floating
 * point coercion anywhere on the wire or in the UI.
 */
import { Decimal, MONEY_SCALE } from "./decimal.js";

export class Money {
  private constructor(readonly paise: bigint) {}

  static zero(): Money {
    return new Money(0n);
  }

  static fromPaise(paise: bigint | number | string): Money {
    const value = typeof paise === "bigint" ? paise : BigInt(paise);
    return new Money(value);
  }

  /** Parse a rupees string such as "11,800.00" or "11800" into paise. */
  static fromRupees(value: string): Money {
    return Money.fromPaise(Decimal.fromString(value, MONEY_SCALE).unscaled);
  }

  static fromDecimal(value: Decimal): Money {
    return Money.fromPaise(value.toPaise().unscaled);
  }

  add(other: Money): Money {
    return new Money(this.paise + other.paise);
  }

  sub(other: Money): Money {
    return new Money(this.paise - other.paise);
  }

  negate(): Money {
    return new Money(-this.paise);
  }

  abs(): Money {
    return this.paise < 0n ? this.negate() : this;
  }

  isZero(): boolean {
    return this.paise === 0n;
  }

  isNegative(): boolean {
    return this.paise < 0n;
  }

  isPositive(): boolean {
    return this.paise > 0n;
  }

  compare(other: Money): -1 | 0 | 1 {
    return this.paise < other.paise ? -1 : this.paise > other.paise ? 1 : 0;
  }

  equals(other: Money): boolean {
    return this.paise === other.paise;
  }

  lessThan(other: Money): boolean {
    return this.paise < other.paise;
  }

  greaterThan(other: Money): boolean {
    return this.paise > other.paise;
  }

  /** A decimal string with exactly two decimals (no grouping). */
  toString(): string {
    return Decimal.of(this.paise, MONEY_SCALE).toFixed(MONEY_SCALE, false);
  }

  /** Grouped Indian-format rupees string, e.g. "11,800.00". */
  toDisplayString(): string {
    return Decimal.of(this.paise, MONEY_SCALE).toFixed(MONEY_SCALE, true);
  }

  toJSON(): string {
    return this.toString();
  }
}

/** Validate that a paise amount is within the supported range. */
export function assertPaiseInRange(paise: bigint, label = "amount"): void {
  const abs = paise < 0n ? -paise : paise;
  if (abs > 1_000_000_000_000_000_000n) {
    throw new RangeError(`${label} exceeds supported range`);
  }
}
