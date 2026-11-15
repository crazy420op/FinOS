// Baseline copy of the pre-redesign deepClone implementation, kept beside the
// benchmark only so before/after numbers can be reproduced in one process.
// Production code imports src/store/clone.ts.
import { Decimal } from "../src/money/decimal.js";
import { Money } from "../src/money/money.js";

export function baselineDeepClone<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value;
  if (typeof value !== "object") return value;

  if (isMoneyLike(value)) return Money.fromPaise(value.paise) as unknown as T;
  if (isDecimalLike(value)) {
    return Decimal.of(value.unscaled, value.scale) as unknown as T;
  }
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;

  if (Array.isArray(value)) {
    return value.map((item) => baselineDeepClone(item)) as unknown as T;
  }

  if (value instanceof Map) {
    const out = new Map<string, unknown>();
    for (const [k, v] of value.entries()) out.set(k, baselineDeepClone(v));
    return out as unknown as T;
  }

  if (value instanceof Set) {
    const out = new Set<unknown>();
    for (const v of value.values()) out.add(baselineDeepClone(v));
    return out as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    out[key] = baselineDeepClone((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

function isMoneyLike(value: object): value is Money {
  return "paise" in value && typeof (value as { paise?: unknown }).paise === "bigint";
}

function isDecimalLike(value: object): value is Decimal {
  const candidate = value as { unscaled?: unknown; scale?: unknown };
  return typeof candidate.unscaled === "bigint" && typeof candidate.scale === "number";
}
