import type { DecimalAmount } from "./contract";

const ZERO = BigInt(0);
const TEN = BigInt(10);
const BPS = BigInt(10_000);

export function atomsToUi(atoms: bigint, decimals: number): DecimalAmount {
  const negative = atoms < ZERO;
  const value = negative ? -atoms : atoms;
  const base = TEN ** BigInt(decimals);
  const whole = value / base;
  const fraction = value % base;
  const sign = negative ? "-" : "";
  if (fraction === ZERO) {
    return `${sign}${whole.toString()}`;
  }
  const fractionText = fraction
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");
  return `${sign}${whole.toString()}.${fractionText}`;
}

export function decimalToUi(
  value: { toFixed?: (n?: number) => string } | number | string,
): DecimalAmount {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "0";
    }
    return trimDecimal(value.toFixed(18));
  }
  if (typeof value === "string") {
    return trimDecimal(value);
  }
  if (value && typeof value.toFixed === "function") {
    return trimDecimal(value.toFixed(18));
  }
  return "0";
}

export function trimDecimal(value: string): DecimalAmount {
  if (!value.includes(".")) {
    return value;
  }
  const trimmed = value.replace(/\.?0+$/, "");
  return trimmed === "-0" ? "0" : trimmed;
}

export function supplyShareBps(amountAtoms: bigint, supplyAtoms: bigint): number {
  if (supplyAtoms <= ZERO) {
    return 0;
  }
  return Number((amountAtoms * BPS) / supplyAtoms);
}

export function curveProgressBps(
  quoteReserveAtoms: bigint,
  thresholdAtoms: bigint,
): number {
  if (thresholdAtoms <= ZERO) {
    return 0;
  }
  const raw = (quoteReserveAtoms * BPS) / thresholdAtoms;
  if (raw > BPS) {
    return 10_000;
  }
  if (raw < ZERO) {
    return 0;
  }
  return Number(raw);
}

export function uiNumberToDecimal(value: number): DecimalAmount {
  if (!Number.isFinite(value)) {
    return "0";
  }
  return trimDecimal(value.toFixed(18));
}
