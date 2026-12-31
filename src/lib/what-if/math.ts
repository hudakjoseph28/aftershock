import { atomsToUi, trimDecimal, uiNumberToDecimal } from "@/lib/live-token/amounts";
import type { WhatIfCandle } from "./types";

const ZERO = BigInt(0);
const BPS = BigInt(10_000);

export function parseUiToAtoms(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  if (!trimmed || !/^\d+(\.\d+)?$/.test(trimmed)) {
    return ZERO;
  }
  const [whole, frac = ""] = trimmed.split(".");
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) + BigInt(fracPadded || "0");
}

export function formatAtoms(atoms: bigint, decimals: number): string {
  return atomsToUi(atoms, decimals);
}

export function shareOfBag(bagAtoms: bigint, shareSoldBps: number): bigint {
  if (bagAtoms <= ZERO || shareSoldBps <= 0) {
    return ZERO;
  }
  return (bagAtoms * BigInt(shareSoldBps)) / BPS;
}

export function supplyShareBps(amountAtoms: bigint, supplyAtoms: bigint): number {
  if (supplyAtoms <= ZERO) {
    return 0;
  }
  return Number((amountAtoms * BPS) / supplyAtoms);
}

export function priceFromReserves(
  quoteReserveAtoms: bigint,
  baseReserveAtoms: bigint,
  quoteDecimals: number,
  baseDecimals: number,
): string {
  if (baseReserveAtoms <= ZERO) {
    return "0";
  }
  const quote = Number(atomsToUi(quoteReserveAtoms, quoteDecimals));
  const base = Number(atomsToUi(baseReserveAtoms, baseDecimals));
  if (!Number.isFinite(quote) || !Number.isFinite(base) || base === 0) {
    return "0";
  }
  return uiNumberToDecimal(quote / base);
}

export function marketCapQuote(priceQuote: string, supplyUi: string): string {
  const price = Number(priceQuote);
  const supply = Number(supplyUi);
  if (!Number.isFinite(price) || !Number.isFinite(supply)) {
    return "0";
  }
  return uiNumberToDecimal(price * supply);
}

export function marketCapUsd(
  marketCapQuoteValue: string,
  quoteUsd?: string,
): string | null {
  if (!quoteUsd) {
    return null;
  }
  const value = Number(marketCapQuoteValue) * Number(quoteUsd);
  if (!Number.isFinite(value)) {
    return null;
  }
  return value.toFixed(2);
}

export function percentMoveBps(before: string, after: string): number {
  const start = Number(before);
  const end = Number(after);
  if (!Number.isFinite(start) || start === 0 || !Number.isFinite(end)) {
    return 0;
  }
  return Math.round(((end - start) / start) * 10_000);
}

export function constantProductSell(params: {
  baseReserveAtoms: bigint;
  quoteReserveAtoms: bigint;
  amountInAtoms: bigint;
  feeBps: number;
}): { amountOutAtoms: bigint; baseAfter: bigint; quoteAfter: bigint } | null {
  const { baseReserveAtoms, quoteReserveAtoms, amountInAtoms } = params;
  if (
    baseReserveAtoms <= ZERO ||
    quoteReserveAtoms <= ZERO ||
    amountInAtoms <= ZERO
  ) {
    return null;
  }
  const feeBps = Math.max(0, Math.min(9_999, Math.floor(params.feeBps)));
  const amountInAfterFee =
    (amountInAtoms * BigInt(10_000 - feeBps)) / BPS;
  if (amountInAfterFee <= ZERO) {
    return null;
  }
  const amountOutAtoms =
    (amountInAfterFee * quoteReserveAtoms) / (baseReserveAtoms + amountInAfterFee);
  if (amountOutAtoms <= ZERO || amountOutAtoms >= quoteReserveAtoms) {
    return null;
  }
  return {
    amountOutAtoms,
    baseAfter: baseReserveAtoms + amountInAtoms,
    quoteAfter: quoteReserveAtoms - amountOutAtoms,
  };
}

export function projectCandles(params: {
  priceBefore: string;
  priceAfter: string;
  quoteOut: string;
  candleCount: number;
  startUnix: number;
  intervalSeconds?: number;
}): WhatIfCandle[] {
  const count = Math.max(1, Math.min(24, Math.floor(params.candleCount)));
  const interval = params.intervalSeconds ?? 60;
  const before = Number(params.priceBefore);
  const after = Number(params.priceAfter);
  const candles: WhatIfCandle[] = [];
  let previous = params.priceBefore;
  for (let i = 0; i < count; i += 1) {
    const progress = (i + 1) / count;
    const closeNum =
      Number.isFinite(before) && Number.isFinite(after)
        ? before + (after - before) * progress
        : after;
    const close = uiNumberToDecimal(closeNum);
    const open = previous;
    const high = Number(open) >= Number(close) ? open : close;
    const low = Number(open) <= Number(close) ? open : close;
    candles.push({
      t: params.startUnix + i * interval,
      open,
      high,
      low,
      close,
      volumeQuote: i === 0 ? trimDecimal(params.quoteOut) : "0",
      source: "projected",
    });
    previous = close;
  }
  return candles;
}

export function feeBpsForDex(dex: string): number {
  const id = dex.toLowerCase();
  if (id.includes("pumpfun") || id.includes("pump.fun") || id === "pumpfun-curve") {
    return 100;
  }
  if (id.includes("pumpswap")) {
    return 25;
  }
  return 25;
}
