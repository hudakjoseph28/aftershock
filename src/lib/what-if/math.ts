function expandExponent(value: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(value);
  if (!m) return value;
  const [, sign, int, frac = "", expText] = m;
  const exp = Number(expText);
  const digits = int + frac;
  const point = int.length + exp;
  let out: string;
  if (point <= 0) out = "0." + "0".repeat(-point) + digits;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = digits.slice(0, point) + "." + digits.slice(point);
  return sign + out;
}

import { atomsToUi, trimDecimal, uiNumberToDecimal } from "@/lib/live-token/amounts";
import type { WhatIfCandle } from "./types";

const ZERO = BigInt(0);
const BPS = BigInt(10_000);

export function parseUiToAtoms(value: string, decimals: number): bigint {
  const trimmed = expandExponent(value.trim());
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

export function constantProductBuy(params: {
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
    (amountInAfterFee * baseReserveAtoms) / (quoteReserveAtoms + amountInAfterFee);
  if (amountOutAtoms <= ZERO || amountOutAtoms >= baseReserveAtoms) {
    return null;
  }
  return {
    amountOutAtoms,
    baseAfter: baseReserveAtoms - amountOutAtoms,
    quoteAfter: quoteReserveAtoms + amountInAtoms,
  };
}

export function splitSoldAtoms(totalAtoms: bigint, chunkCount: number): bigint[] {
  const count = Math.max(1, Math.floor(chunkCount));
  if (totalAtoms <= ZERO) {
    return Array.from({ length: count }, () => ZERO);
  }
  const base = totalAtoms / BigInt(count);
  const chunks = Array.from({ length: count }, () => base);
  chunks[count - 1] = totalAtoms - base * BigInt(count - 1);
  return chunks;
}

export function splitShareBps(shareSoldBps: number, chunkCount: number): number[] {
  const count = Math.max(1, Math.floor(chunkCount));
  const base = Math.floor(shareSoldBps / count);
  const shares = Array.from({ length: count }, () => base);
  shares[count - 1] = shareSoldBps - base * (count - 1);
  return shares;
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

export function projectTwapCandles(params: {
  priceBefore: string;
  chunkPrices: string[];
  chunkVolumes: string[];
  candleCount: number;
  startUnix: number;
  durationMinutes: number;
}): WhatIfCandle[] {
  const count = Math.max(1, Math.min(24, Math.floor(params.candleCount)));
  const durationSeconds = Math.max(60, Math.floor(params.durationMinutes) * 60);
  const interval = Math.max(1, Math.floor(durationSeconds / count));
  const prices = [params.priceBefore, ...params.chunkPrices];
  const candles: WhatIfCandle[] = [];
  let previous = params.priceBefore;
  for (let i = 0; i < count; i += 1) {
    const startProgress = i / count;
    const endProgress = (i + 1) / count;
    const startIdx = Math.min(
      prices.length - 1,
      Math.floor(startProgress * (prices.length - 1)),
    );
    const endIdx = Math.min(
      prices.length - 1,
      Math.max(startIdx, Math.ceil(endProgress * (prices.length - 1))),
    );
    const window = prices.slice(startIdx, endIdx + 1).map(Number);
    const closeNum = Number(prices[endIdx]);
    const close = uiNumberToDecimal(
      Number.isFinite(closeNum) ? closeNum : Number(previous),
    );
    const open = previous;
    const highNum = Math.max(Number(open), ...window.filter(Number.isFinite));
    const lowNum = Math.min(Number(open), ...window.filter(Number.isFinite));
    const chunkStart = Math.floor(startProgress * params.chunkVolumes.length);
    const chunkEnd = Math.max(
      chunkStart,
      Math.ceil(endProgress * params.chunkVolumes.length),
    );
    let volume = 0;
    for (let c = chunkStart; c < chunkEnd && c < params.chunkVolumes.length; c += 1) {
      volume += Number(params.chunkVolumes[c]) || 0;
    }
    candles.push({
      t: params.startUnix + i * interval,
      open,
      high: uiNumberToDecimal(highNum),
      low: uiNumberToDecimal(lowNum),
      close,
      volumeQuote: trimDecimal(volume.toFixed(18)),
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
