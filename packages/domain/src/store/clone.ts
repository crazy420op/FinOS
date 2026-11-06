import { Decimal } from "../money/decimal.js";
import { Money } from "../money/money.js";

/**
 * Deep clone that preserves Money/Decimal/Date instances. Used by the
 * in-memory store to snapshot transaction state for rollback. Only handles
 * JSON-ish data plus those three classes.
 */
export function deepClone<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value;
  if (typeof value !== "object") return value;

  if (isMoneyLike(value)) return Money.fromPaise(value.paise) as unknown as T;
  if (isDecimalLike(value)) {
    return Decimal.of(value.unscaled, value.scale) as unknown as T;
  }
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;

  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T;
  }

  if (value instanceof Map) {
    const out = new Map<string, unknown>();
    for (const [k, v] of value.entries()) out.set(k, deepClone(v));
    return out as unknown as T;
  }

  if (value instanceof Set) {
    const out = new Set<unknown>();
    for (const v of value.values()) out.add(deepClone(v));
    return out as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    out[key] = deepClone((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

/**
 * Structural checks, not `instanceof`: Next.js can evaluate this module in more
 * than one server bundle, so a Money created by one route may reach a store
 * running a different copy of the class. `instanceof` would then silently strip
 * its prototype and later arithmetic would fail.
 */
function isMoneyLike(value: object): value is Money {
  return "paise" in value && typeof (value as { paise?: unknown }).paise === "bigint";
}

function isDecimalLike(value: object): value is Decimal {
  const candidate = value as { unscaled?: unknown; scale?: unknown };
  return typeof candidate.unscaled === "bigint" && typeof candidate.scale === "number";
}
