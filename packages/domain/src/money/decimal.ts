/**
 * Exact fixed-point decimal arithmetic on `bigint`.
 *
 * finOS money is integer paise (BIGINT) and catalogue quantities / unit
 * prices are fixed-scale NUMERIC (scale 6 by default). Nothing in this file
 * may coerce a value through a JavaScript `number`. All values are carried as
 * bigint-scaled integers with an explicit scale.
 */

export type RoundingMode = "HALF_UP" | "HALF_EVEN" | "DOWN" | "UP";

const POW10_CACHE = new Map<number, bigint>();

/** 10 ** n for n >= 0, memoised. */
export function pow10(n: number): bigint {
  if (!Number.isInteger(n) || n < 0) {
    throw new RangeError(`pow10 expects a non-negative integer, got ${n}`);
  }
  const cached = POW10_CACHE.get(n);
  if (cached !== undefined) return cached;
  let result = 1n;
  let base = 10n;
  let exp = n;
  while (exp > 0) {
    if (exp & 1) result *= base;
    base *= base;
    exp >>= 1;
  }
  POW10_CACHE.set(n, result);
  return result;
}

/** The documented money scale: two decimal places (paise). */
export const MONEY_SCALE = 2;
/** The documented catalogue scale for quantity and unit price. */
export const CATALOGUE_SCALE = 6;

/**
 * Round an unsigned magnitude with the given mode.
 * `magnitude` is a non-negative bigint, `divisor` is a positive bigint.
 * Returns the rounded integer quotient.
 */
function roundDivMagnitude(magnitude: bigint, divisor: bigint, mode: RoundingMode): bigint {
  const quotient = magnitude / divisor;
  const remainder = magnitude % divisor;
  if (remainder === 0n) return quotient;
  const half = divisor / 2n;
  const isHalf = remainder * 2n === divisor;
  switch (mode) {
    case "DOWN":
      return quotient;
    case "UP":
      return quotient + 1n;
    case "HALF_UP":
      // Compare 2*remainder so odd divisors round at the true midpoint
      // (e.g. 1/3, 2/5) instead of at floor(divisor/2).
      return remainder * 2n >= divisor ? quotient + 1n : quotient;
    case "HALF_EVEN":
      if (!isHalf) return remainder > half ? quotient + 1n : quotient;
      return quotient % 2n === 0n ? quotient : quotient + 1n;
    default: {
      const exhaustive: never = mode;
      throw new Error(`Unknown rounding mode: ${String(exhaustive)}`);
    }
  }
}

function signOf(value: bigint): 1 | -1 | 0 {
  return value > 0n ? 1 : value < 0n ? -1 : 0;
}

/** An exact fixed-point decimal. Immutable. */
export class Decimal {
  private constructor(
    readonly unscaled: bigint,
    readonly scale: number,
  ) {}

  static of(unscaled: bigint, scale: number): Decimal {
    if (!Number.isInteger(scale) || scale < 0) {
      throw new RangeError(`scale must be a non-negative integer, got ${scale}`);
    }
    return new Decimal(unscaled, scale);
  }

  static zero(scale = CATALOGUE_SCALE): Decimal {
    return Decimal.of(0n, scale);
  }

  static one(scale = CATALOGUE_SCALE): Decimal {
    return Decimal.of(pow10(scale), scale);
  }

  static fromInt(value: bigint | number, scale = CATALOGUE_SCALE): Decimal {
    const v = typeof value === "number" ? BigInt(value) : value;
    return Decimal.of(v * pow10(scale), scale);
  }

  /** Parse a decimal string such as "12.5", "1,234.56" or "-0.000001". */
  static fromString(value: string, scale = CATALOGUE_SCALE): Decimal {
    const cleaned = value.replace(/[,\s]/g, "");
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
      throw new RangeError(`Invalid decimal string: ${JSON.stringify(value)}`);
    }
    const negative = cleaned.startsWith("-");
    const body = negative ? cleaned.slice(1) : cleaned;
    const dotIndex = body.indexOf(".");
    const intPart = dotIndex === -1 ? body : body.slice(0, dotIndex);
    const fracPart = dotIndex === -1 ? "" : body.slice(dotIndex + 1);
    if (fracPart.length > scale) {
      throw new RangeError(
        `Decimal ${JSON.stringify(value)} exceeds scale ${scale}; round before constructing`,
      );
    }
    const unscaled = BigInt(intPart) * pow10(scale) + BigInt(fracPart.padEnd(scale, "0"));
    return Decimal.of(negative ? -unscaled : unscaled, scale);
  }

  /** Build a decimal at the given scale from integer paise-style units. */
  static fromScaledInt(value: bigint, scale: number): Decimal {
    return Decimal.of(value, scale);
  }

  /** Value as an integer at scale 0 (only when scale is 0; convenience). */
  toBigInt(): bigint {
    if (this.scale === 0) return this.unscaled;
    return this.round(0, "DOWN").unscaled;
  }

  isZero(): boolean {
    return this.unscaled === 0n;
  }

  isNegative(): boolean {
    return this.unscaled < 0n;
  }

  sign(): 1 | -1 | 0 {
    return signOf(this.unscaled);
  }

  negate(): Decimal {
    return Decimal.of(-this.unscaled, this.scale);
  }

  abs(): Decimal {
    return this.unscaled < 0n ? this.negate() : this;
  }

  private align(other: Decimal): [bigint, bigint, number] {
    const scale = Math.max(this.scale, other.scale);
    const a = this.unscaled * pow10(scale - this.scale);
    const b = other.unscaled * pow10(scale - other.scale);
    return [a, b, scale];
  }

  add(other: Decimal): Decimal {
    const [a, b, scale] = this.align(other);
    return Decimal.of(a + b, scale);
  }

  sub(other: Decimal): Decimal {
    const [a, b, scale] = this.align(other);
    return Decimal.of(a - b, scale);
  }

  mul(other: Decimal): Decimal {
    return Decimal.of(this.unscaled * other.unscaled, this.scale + other.scale);
  }

  /**
   * Divide `this` by `other`, producing a result with `targetScale` decimal
   * places, rounded with `mode`.
   */
  div(other: Decimal, targetScale: number, mode: RoundingMode = "HALF_UP"): Decimal {
    if (other.unscaled === 0n) throw new RangeError("Division by zero");
    if (this.unscaled === 0n) return Decimal.of(0n, targetScale);
    const sign = signOf(this.unscaled) * signOf(other.unscaled);
    const a = this.unscaled < 0n ? -this.unscaled : this.unscaled;
    const b = other.unscaled < 0n ? -other.unscaled : other.unscaled;
    // a / b scaled to targetScale: a * 10^(targetScale + b.scale - a.scale) / b
    const shift = targetScale + other.scale - this.scale;
    let numerator = a;
    let denominator = b;
    if (shift >= 0) numerator *= pow10(shift);
    else denominator *= pow10(-shift);
    const magnitude = roundDivMagnitude(numerator, denominator, mode);
    const resultUnscaled = sign < 0 ? -magnitude : magnitude;
    return Decimal.of(resultUnscaled, targetScale);
  }

  /** Round to `scale` decimal places. */
  round(scale: number, mode: RoundingMode = "HALF_UP"): Decimal {
    if (!Number.isInteger(scale) || scale < 0) {
      throw new RangeError(`scale must be a non-negative integer, got ${scale}`);
    }
    if (scale >= this.scale) return Decimal.of(this.unscaled * pow10(scale - this.scale), scale);
    const sign = signOf(this.unscaled);
    const magnitude = this.unscaled < 0n ? -this.unscaled : this.unscaled;
    const divisor = pow10(this.scale - scale);
    const rounded = roundDivMagnitude(magnitude, divisor, mode);
    return Decimal.of(sign < 0 ? -rounded : rounded, scale);
  }

  /** Round to integer paise (scale 2), the documented money policy. */
  toPaise(): Decimal {
    return this.round(MONEY_SCALE, "HALF_UP");
  }

  compare(other: Decimal): -1 | 0 | 1 {
    const [a, b] = this.align(other);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  equals(other: Decimal): boolean {
    return this.compare(other) === 0;
  }

  lessThan(other: Decimal): boolean {
    return this.compare(other) < 0;
  }

  greaterThan(other: Decimal): boolean {
    return this.compare(other) > 0;
  }

  /** Render with exactly `scale` decimals (grouped with commas). */
  toFixed(scale = this.scale, group = false): string {
    if (scale < 0) throw new RangeError("scale must be non-negative");
    const rounded = this.round(scale, "HALF_UP");
    const negative = rounded.unscaled < 0n;
    const magnitude = negative ? -rounded.unscaled : rounded.unscaled;
    const intPart = magnitude / pow10(scale);
    const fracPart = (magnitude % pow10(scale)).toString().padStart(scale, "0");
    const intStr = group ? intPart.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",") : intPart.toString();
    return `${negative ? "-" : ""}${intStr}.${fracPart}`;
  }

  toString(): string {
    // Compact representation without trailing zeros.
    if (this.unscaled === 0n) return "0";
    const negative = this.unscaled < 0n;
    const magnitude = negative ? -this.unscaled : this.unscaled;
    const intPart = magnitude / pow10(this.scale);
    let fracPart = (magnitude % pow10(this.scale)).toString().padStart(this.scale, "0");
    fracPart = fracPart.replace(/0+$/, "");
    return `${negative ? "-" : ""}${intPart}${fracPart ? "." + fracPart : ""}`;
  }

  toJSON(): string {
    return this.toString();
  }
}

/** The maximum safe integer number of paise per line (guards absurd input). */
export const MAX_PAISE = 1_000_000_000_000_000_000n; // 10^18 paise ≈ ₹10^16

/**
 * Compute `roundHalfUp(numerator / denominator)` as a bigint, preserving the
 * sign of the quotient. Used for COGS costing and allocation proration where
 * the divisor is never zero.
 */
export function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError("Division by zero");
  const sign = signOf(numerator) * signOf(denominator);
  const a = numerator < 0n ? -numerator : numerator;
  const b = denominator < 0n ? -denominator : denominator;
  const quotient = roundDivMagnitude(a, b, "HALF_UP");
  return sign < 0 ? -quotient : quotient;
}

/**
 * Prorate integer paise by `part / whole`, aligning decimal scales before
 * HALF_UP rounding so public callers can pass quantities at any scale.
 */
export function proratePaise(paise: bigint, part: Decimal, whole: Decimal): bigint {
  return roundHalfUpDiv(
    paise * part.unscaled * pow10(whole.scale),
    whole.unscaled * pow10(part.scale),
  );
}
