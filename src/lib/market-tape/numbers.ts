import type { DecimalAmount } from "@/lib/live-token/contract";
import { trimDecimal } from "@/lib/live-token/amounts";

export function asNumber(value: string | number | undefined | null): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value !== "string" || !value.trim()) {
    return 0;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function asDecimal(value: number): DecimalAmount {
  if (!Number.isFinite(value)) {
    return "0";
  }
  return trimDecimal(value.toFixed(12));
}

export function addDecimal(a: DecimalAmount, b: DecimalAmount): DecimalAmount {
  return asDecimal(asNumber(a) + asNumber(b));
}

export function subDecimal(a: DecimalAmount, b: DecimalAmount): DecimalAmount {
  return asDecimal(asNumber(a) - asNumber(b));
}

export function moveBps(before: number, after: number): number | null {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === 0) {
    return null;
  }
  return Math.round(((after - before) / before) * 10_000);
}

export function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function unixFromIso(value: string): number {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

export { trimDecimal };
