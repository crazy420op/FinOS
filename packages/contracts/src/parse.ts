/**
 * Boundary parsers that convert wire strings into exact bigint-scaled integers
 * without floating point. The web layer uses these to construct domain
 * Money/Decimal values.
 */

export interface ParsedMoney {
  paise: bigint;
}

export interface ParsedDecimal {
  unscaled: bigint;
  scale: number;
}

const MONEY_RE = /^-?[0-9]+(\.[0-9]{1,2})?$/;
const DECIMAL_RE = /^-?[0-9]+(\.[0-9]+)?$/;

export function parseMoney(value: string): ParsedMoney {
  if (typeof value !== "string" || !MONEY_RE.test(value)) {
    throw new RangeError(`Invalid money value: ${JSON.stringify(value)}`);
  }
  const negative = value.startsWith("-");
  const body = negative ? value.slice(1) : value;
  const dot = body.indexOf(".");
  const intPart = dot === -1 ? body : body.slice(0, dot);
  const fracPart = dot === -1 ? "" : body.slice(dot + 1);
  const paise = BigInt(intPart) * 100n + BigInt(fracPart.padEnd(2, "0"));
  return { paise: negative ? -paise : paise };
}

export function parseDecimal(value: string, scale = 6): ParsedDecimal {
  if (typeof value !== "string" || !DECIMAL_RE.test(value)) {
    throw new RangeError(`Invalid decimal value: ${JSON.stringify(value)}`);
  }
  const negative = value.startsWith("-");
  const body = negative ? value.slice(1) : value;
  const dot = body.indexOf(".");
  const intPart = dot === -1 ? body : body.slice(0, dot);
  const fracPart = dot === -1 ? "" : body.slice(dot + 1);
  if (fracPart.length > scale) {
    throw new RangeError(`Decimal ${JSON.stringify(value)} exceeds scale ${scale}`);
  }
  const unscaled = BigInt(intPart) * 10n ** BigInt(scale) + BigInt(fracPart.padEnd(scale, "0"));
  return { unscaled: negative ? -unscaled : unscaled, scale };
}

export function serializePaise(paise: bigint): string {
  const negative = paise < 0n;
  const magnitude = negative ? -paise : paise;
  const rupees = magnitude / 100n;
  const paisePart = (magnitude % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${rupees}.${paisePart}`;
}
