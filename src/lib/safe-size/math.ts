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

const ZERO = BigInt(0);
const BPS = BigInt(10_000);
export const LAMPORTS_PER_SOL = BigInt(1_000_000_000);
export const SEARCH_STEP_LAMPORTS = BigInt(1_000_000); // 0.001 SOL
export const MAX_SEARCH_LAMPORTS = BigInt(100_000) * LAMPORTS_PER_SOL;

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

export function formatSol(lamports: bigint): string {
  return atomsToUi(lamports, 9);
}

export function asInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

export function feeBpsForDex(dex: string): number {
  const id = dex.toLowerCase();
  if (id.includes("pumpfun") || id.includes("pump.fun") || id === "pumpfun-curve") {
    return 100;
  }
  return 25;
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
  const feeAtoms = (amountInAtoms * BigInt(feeBps)) / BPS;
  const inAfterFee = amountInAtoms - feeAtoms;
  if (inAfterFee <= ZERO) {
    return null;
  }
  const amountOutAtoms =
    (quoteReserveAtoms * inAfterFee) / (baseReserveAtoms + inAfterFee);
  if (amountOutAtoms <= ZERO || amountOutAtoms >= quoteReserveAtoms) {
    return null;
  }
  return {
    amountOutAtoms,
    baseAfter: baseReserveAtoms + inAfterFee,
    quoteAfter: quoteReserveAtoms - amountOutAtoms,
  };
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
  const feeAtoms = (amountInAtoms * BigInt(feeBps)) / BPS;
  const inAfterFee = amountInAtoms - feeAtoms;
  if (inAfterFee <= ZERO) {
    return null;
  }
  const amountOutAtoms =
    (baseReserveAtoms * inAfterFee) / (quoteReserveAtoms + inAfterFee);
  if (amountOutAtoms <= ZERO || amountOutAtoms >= baseReserveAtoms) {
    return null;
  }
  return {
    amountOutAtoms,
    baseAfter: baseReserveAtoms - amountOutAtoms,
    quoteAfter: quoteReserveAtoms + inAfterFee,
  };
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

/** Sell fill vs pre-exit spot, as a positive basis-point number. */
export function exitSlippageBps(params: {
  tokensInAtoms: bigint;
  quoteOutAtoms: bigint;
  baseDecimals: number;
  quoteDecimals: number;
  preExitPrice: string;
}): number {
  const tokens = Number(atomsToUi(params.tokensInAtoms, params.baseDecimals));
  const quoteOut = Number(atomsToUi(params.quoteOutAtoms, params.quoteDecimals));
  const preExit = Number(params.preExitPrice);
  if (
    !(tokens > 0) ||
    !Number.isFinite(quoteOut) ||
    !Number.isFinite(preExit) ||
    preExit <= 0
  ) {
    return 10_000;
  }
  const fillPrice = quoteOut / tokens;
  if (!Number.isFinite(fillPrice) || fillPrice <= 0) {
    return 10_000;
  }
  const raw = Math.round((1 - fillPrice / preExit) * 10_000);
  return raw < 0 ? 0 : raw;
}

export function splitChunks(totalAtoms: bigint, chunkCount: number): bigint[] {
  const count = Math.max(1, Math.floor(chunkCount));
  if (totalAtoms <= ZERO) {
    return Array.from({ length: count }, () => ZERO);
  }
  const base = totalAtoms / BigInt(count);
  const chunks = Array.from({ length: count }, () => base);
  chunks[count - 1] = totalAtoms - base * BigInt(count - 1);
  return chunks;
}

export function solToQuoteAtoms(params: {
  buyLamports: bigint;
  quoteMint: string;
  quoteDecimals: number;
  solMint: string;
  solUsd?: string;
}): bigint | null {
  if (params.buyLamports <= ZERO) {
    return ZERO;
  }
  if (params.quoteMint === params.solMint) {
    if (params.quoteDecimals === 9) {
      return params.buyLamports;
    }
    const ui = Number(atomsToUi(params.buyLamports, 9));
    return parseUiToAtoms(uiNumberToDecimal(ui), params.quoteDecimals);
  }
  const solUsd = Number(params.solUsd);
  if (!Number.isFinite(solUsd) || solUsd <= 0) {
    return null;
  }
  const solUi = Number(atomsToUi(params.buyLamports, 9));
  const quoteUi = solUi * solUsd;
  return parseUiToAtoms(uiNumberToDecimal(quoteUi), params.quoteDecimals);
}

export function quoteAtomsToSolLamports(params: {
  quoteAtoms: bigint;
  quoteMint: string;
  quoteDecimals: number;
  solMint: string;
  solUsd?: string;
}): bigint | null {
  if (params.quoteAtoms <= ZERO) {
    return ZERO;
  }
  if (params.quoteMint === params.solMint) {
    if (params.quoteDecimals === 9) {
      return params.quoteAtoms;
    }
    const ui = Number(atomsToUi(params.quoteAtoms, params.quoteDecimals));
    return parseUiToAtoms(uiNumberToDecimal(ui), 9);
  }
  const solUsd = Number(params.solUsd);
  if (!Number.isFinite(solUsd) || solUsd <= 0) {
    return null;
  }
  const quoteUi = Number(atomsToUi(params.quoteAtoms, params.quoteDecimals));
  const solUi = quoteUi / solUsd;
  return parseUiToAtoms(uiNumberToDecimal(solUi), 9);
}

export function snapLamports(lamports: bigint): bigint {
  if (lamports <= ZERO) return ZERO;
  const snapped = (lamports / SEARCH_STEP_LAMPORTS) * SEARCH_STEP_LAMPORTS;
  return snapped > ZERO ? snapped : SEARCH_STEP_LAMPORTS;
}

export function curveBuyLamports(params: {
  curvePoints: number;
  maxBuyLamports: bigint;
  upperLamports: bigint;
}): bigint[] {
  const count = Math.max(5, Math.min(24, Math.floor(params.curvePoints)));
  const minLamports = SEARCH_STEP_LAMPORTS;
  let high = params.upperLamports;
  if (params.maxBuyLamports > ZERO) {
    const doubled = params.maxBuyLamports * BigInt(2);
    if (doubled > high) high = doubled;
  }
  if (high < minLamports * BigInt(count)) {
    high = minLamports * BigInt(count);
  }
  if (high > MAX_SEARCH_LAMPORTS) {
    high = MAX_SEARCH_LAMPORTS;
  }

  const sizes = new Set<string>();
  const logMin = Math.log(Number(minLamports));
  const logMax = Math.log(Number(high));
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0 : i / (count - 1);
    const raw = BigInt(Math.round(Math.exp(logMin + (logMax - logMin) * t)));
    sizes.add(snapLamports(raw).toString());
  }
  if (params.maxBuyLamports > ZERO) {
    sizes.add(snapLamports(params.maxBuyLamports).toString());
  }
  const sorted = [...sizes]
    .map((value) => BigInt(value))
    .filter((value) => value > ZERO)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  if (sorted.length <= count) {
    return sorted;
  }
  const kept = new Set<string>([
    sorted[0].toString(),
    sorted[sorted.length - 1].toString(),
  ]);
  if (params.maxBuyLamports > ZERO) {
    kept.add(snapLamports(params.maxBuyLamports).toString());
  }
  for (const size of sorted) {
    if (kept.size >= count) break;
    kept.add(size.toString());
  }
  return [...kept]
    .map((value) => BigInt(value))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function formatCurveSol(lamports: bigint): string {
  return trimDecimal(formatSol(lamports));
}
