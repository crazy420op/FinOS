import { Decimal } from "../money/decimal.js";
import { Money } from "../money/money.js";

/**
 * Deep clone that preserves Money/Decimal/Date instances, and Map/Set
 * containers. Used by the in-memory store to detach snapshots and transaction
 * state from every retained input and output alias.
 *
 * Money/Decimal shape checks remain as a fallback for values created by
 * another bundle copy of the classes: Next.js can evaluate this module in
 * more than one server bundle, and `instanceof` alone would silently strip
 * their prototypes and later arithmetic would fail.
 */
export function deepClone<T>(value: T): T {
  return cloneValue(value) as T;
}

function cloneValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(cloneValue);

  const constructor = (value as { constructor?: unknown }).constructor;

  if (constructor === Money) {
    return Money.fromPaise((value as Money).paise);
  }
  if (constructor === Decimal) {
    const decimal = value as Decimal;
    return Decimal.of(decimal.unscaled, decimal.scale);
  }
  if (constructor === Date) {
    return new Date((value as Date).getTime());
  }
  if (constructor === Map) {
    return cloneMap(value as Map<unknown, unknown>);
  }
  if (constructor === Set) {
    return cloneSet(value as Set<unknown>);
  }

  const structural = cloneStructuralValue(value);
  if (structural !== undefined) return structural;

  return clonePlain(value);
}

/**
 * Cross-bundle fallback. A foreign Money/Decimal is still a plain object in
 * shape terms, so it clones into the local class. Only the two exact shapes
 * are recognised; ordinary one- or two-field records fall through untouched.
 */
function cloneStructuralValue(value: object): object | undefined {
  const paise = (value as { paise?: unknown }).paise;
  if (typeof paise === "bigint") return Money.fromPaise(paise);

  const candidate = value as { unscaled?: unknown; scale?: unknown };
  if (typeof candidate.unscaled === "bigint" && typeof candidate.scale === "number") {
    return Decimal.of(candidate.unscaled, candidate.scale);
  }

  return undefined;
}

function clonePlain(value: object): object {
  const out: Record<string, unknown> = {};
  const keys = Object.keys(value);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]!;
    out[key] = cloneValue((value as Record<string, unknown>)[key]);
  }
  return out;
}

function cloneMap(value: Map<unknown, unknown>): Map<unknown, unknown> {
  const out = new Map<unknown, unknown>();
  for (const [key, item] of value) out.set(cloneValue(key), cloneValue(item));
  return out;
}

function cloneSet(value: Set<unknown>): Set<unknown> {
  const out = new Set<unknown>();
  for (const item of value) out.add(cloneValue(item));
  return out;
}
