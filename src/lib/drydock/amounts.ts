import type { DecimalAmount } from "./contract";

const ZERO = BigInt(0);
const TEN = BigInt(10);

export function pow10(decimals: number): bigint {
  return TEN ** BigInt(decimals);
}

export function parseUiAmount(value: DecimalAmount, decimals: number): bigint {
  const trimmed = value.trim();
  if (!trimmed || trimmed === ".") {
    throw new Error("invalid amount");
  }
  const negative = trimmed.startsWith("-");
  const raw = negative ? trimmed.slice(1) : trimmed;
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new Error("invalid amount");
  }
  const [whole, frac = ""] = raw.split(".");
  if (frac.length > decimals) {
    const kept = frac.slice(0, decimals);
    const atoms = BigInt(whole + kept.padEnd(decimals, "0"));
    return negative ? -atoms : atoms;
  }
  const atoms = BigInt(whole + frac.padEnd(decimals, "0"));
  return negative ? -atoms : atoms;
}

export function formatUiAmount(atoms: bigint, decimals: number): DecimalAmount {
  const negative = atoms < ZERO;
  const abs = negative ? -atoms : atoms;
  const scale = pow10(decimals);
  const whole = abs / scale;
  const frac = abs % scale;
  if (frac === ZERO) {
    return `${negative ? "-" : ""}${whole.toString(10)}`;
  }
  const fracText = frac.toString(10).padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole.toString(10)}.${fracText}`;
}

export function formatPrice(value: {
  toString(): string;
  toFixed?: (digits?: number) => string;
}): DecimalAmount {
  const text =
    typeof value.toFixed === "function" ? value.toFixed(18) : value.toString();
  if (!text.includes(".")) return text;
  const trimmed = text.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return trimmed === "-0" ? "0" : trimmed || "0";
}

export function atomsToBigInt(value: { toString(base?: number): string }): bigint {
  return BigInt(value.toString(10));
}

export function uiFromAtoms(atoms: bigint, decimals: number): number {
  return Number(formatUiAmount(atoms, decimals));
}

export function impactBps(priceBefore: string, priceAfter: string): number {
  const before = Number(priceBefore);
  const after = Number(priceAfter);
  if (!Number.isFinite(before) || before === 0 || !Number.isFinite(after)) {
    return 0;
  }
  return Math.round(((after - before) / before) * 10_000);
}

export function shareBps(amount: bigint, supply: bigint): number {
  if (supply === ZERO) return 0;
  return Number((amount * BigInt(10_000)) / supply);
}

export function mulBps(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps)) / BigInt(10_000);
}
