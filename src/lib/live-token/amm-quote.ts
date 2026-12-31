import {
  JUPITER_QUOTE_URL,
  QUOTE_CACHE_MS,
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "./constants";
import { atomsToUi } from "./amounts";
import { readFreshCache, writeCache } from "./cache";
import { asNumber, asRecord, asString, fetchJsonRetry } from "./http";
import type { QuoteMethod } from "./contract";

export interface AmmQuote {
  quoteMethod: QuoteMethod;
  amountInAtoms: bigint;
  amountOutAtoms: bigint;
  feeAtoms: bigint;
  feeBps: number;
  priceBefore: string;
  priceAfter: string;
  impactBps: number;
  amountOutAsset: "SOL" | "USDC" | string;
}

function priceFromReserves(
  baseAtoms: bigint,
  quoteAtoms: bigint,
  baseDecimals: number,
  quoteDecimals: number,
): string {
  if (baseAtoms <= BigInt(0) || quoteAtoms <= BigInt(0)) {
    return "0";
  }
  const base = Number(baseAtoms) / 10 ** baseDecimals;
  const quote = Number(quoteAtoms) / 10 ** quoteDecimals;
  if (!(base > 0)) return "0";
  return (quote / base).toFixed(18).replace(/\.?0+$/, "");
}

export function constantProductSell(params: {
  amountInAtoms: bigint;
  baseReserveAtoms: bigint;
  quoteReserveAtoms: bigint;
  baseDecimals: number;
  quoteDecimals: number;
  feeBps?: number;
  quoteMint: string;
}): AmmQuote | null {
  const feeBps = params.feeBps ?? 25;
  if (
    params.amountInAtoms <= BigInt(0) ||
    params.baseReserveAtoms <= BigInt(0) ||
    params.quoteReserveAtoms <= BigInt(0)
  ) {
    return null;
  }
  const feeAtoms = (params.amountInAtoms * BigInt(feeBps)) / BigInt(10_000);
  const inAfterFee = params.amountInAtoms - feeAtoms;
  if (inAfterFee <= BigInt(0)) {
    return null;
  }
  const amountOutAtoms =
    (params.quoteReserveAtoms * inAfterFee) /
    (params.baseReserveAtoms + inAfterFee);
  if (amountOutAtoms < BigInt(0)) {
    return null;
  }
  const priceBefore = priceFromReserves(
    params.baseReserveAtoms,
    params.quoteReserveAtoms,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const priceAfter = priceFromReserves(
    params.baseReserveAtoms + inAfterFee,
    params.quoteReserveAtoms - amountOutAtoms,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const impactBps =
    Number(priceBefore) > 0
      ? Math.round((Number(priceAfter) / Number(priceBefore) - 1) * 10_000)
      : 0;
  return {
    quoteMethod: "constant-product",
    amountInAtoms: params.amountInAtoms,
    amountOutAtoms,
    feeAtoms,
    feeBps,
    priceBefore,
    priceAfter,
    impactBps,
    amountOutAsset:
      params.quoteMint === WRAPPED_SOL_MINT
        ? "SOL"
        : params.quoteMint === USDC_MINT
          ? "USDC"
          : params.quoteMint,
  };
}

export function constantProductBuy(params: {
  amountInAtoms: bigint;
  baseReserveAtoms: bigint;
  quoteReserveAtoms: bigint;
  baseDecimals: number;
  quoteDecimals: number;
  feeBps?: number;
  quoteMint: string;
}): AmmQuote | null {
  const feeBps = params.feeBps ?? 25;
  if (
    params.amountInAtoms <= BigInt(0) ||
    params.baseReserveAtoms <= BigInt(0) ||
    params.quoteReserveAtoms <= BigInt(0)
  ) {
    return null;
  }
  const feeAtoms = (params.amountInAtoms * BigInt(feeBps)) / BigInt(10_000);
  const inAfterFee = params.amountInAtoms - feeAtoms;
  if (inAfterFee <= BigInt(0)) {
    return null;
  }
  const amountOutAtoms =
    (params.baseReserveAtoms * inAfterFee) /
    (params.quoteReserveAtoms + inAfterFee);
  if (amountOutAtoms < BigInt(0)) {
    return null;
  }
  const priceBefore = priceFromReserves(
    params.baseReserveAtoms,
    params.quoteReserveAtoms,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const priceAfter = priceFromReserves(
    params.baseReserveAtoms - amountOutAtoms,
    params.quoteReserveAtoms + inAfterFee,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const impactBps =
    Number(priceBefore) > 0
      ? Math.round((Number(priceAfter) / Number(priceBefore) - 1) * 10_000)
      : 0;
  return {
    quoteMethod: "constant-product",
    amountInAtoms: params.amountInAtoms,
    amountOutAtoms,
    feeAtoms,
    feeBps,
    priceBefore,
    priceAfter,
    impactBps,
    amountOutAsset:
      params.quoteMint === WRAPPED_SOL_MINT
        ? "SOL"
        : params.quoteMint === USDC_MINT
          ? "USDC"
          : params.quoteMint,
  };
}

export async function jupiterQuote(params: {
  inputMint: string;
  outputMint: string;
  amountAtoms: bigint;
}): Promise<{ outAmount: bigint; priceImpactPct: number } | null> {
  if (params.amountAtoms <= BigInt(0)) {
    return null;
  }
  const cacheKey = `jup:${params.inputMint}:${params.outputMint}:${params.amountAtoms.toString()}`;
  const fresh = readFreshCache<{ outAmount: string; priceImpactPct: number }>(
    cacheKey,
    QUOTE_CACHE_MS,
  );
  if (fresh) {
    return {
      outAmount: BigInt(fresh.value.outAmount),
      priceImpactPct: fresh.value.priceImpactPct,
    };
  }
  const url =
    `${JUPITER_QUOTE_URL}?inputMint=${params.inputMint}` +
    `&outputMint=${params.outputMint}` +
    `&amount=${params.amountAtoms.toString()}` +
    `&slippageBps=50`;
  try {
    const response = await fetchJsonRetry(url, { timeoutMs: 8_000 });
    if (response.status !== 200) {
      return null;
    }
    const body = asRecord(response.body);
    const out = asString(body?.outAmount);
    if (!out) {
      return null;
    }
    const priceImpactPct = asNumber(body?.priceImpactPct) ?? 0;
    writeCache(
      cacheKey,
      { outAmount: out, priceImpactPct },
      "jupiter",
    );
    return { outAmount: BigInt(out), priceImpactPct };
  } catch {
    return null;
  }
}

export async function aggregatorSell(params: {
  mint: string;
  quoteMint: string;
  amountInAtoms: bigint;
  quoteDecimals: number;
  spotPrice: string;
}): Promise<AmmQuote | null> {
  const quoted = await jupiterQuote({
    inputMint: params.mint,
    outputMint: params.quoteMint,
    amountAtoms: params.amountInAtoms,
  });
  if (!quoted) {
    return null;
  }
  const amountOutUi = Number(atomsToUi(quoted.outAmount, params.quoteDecimals));
  const amountInUi = Number(params.amountInAtoms); // caller converts impact separately if needed
  void amountInUi;
  const implied =
    params.amountInAtoms > BigInt(0)
      ? amountOutUi / (Number(params.amountInAtoms) || 1)
      : 0;
  void implied;
  const priceBefore = params.spotPrice || "0";
  const impactBps = Math.round(-Math.abs(quoted.priceImpactPct) * 100);
  const priceAfter =
    Number(priceBefore) > 0
      ? (Number(priceBefore) * (1 + impactBps / 10_000)).toFixed(18).replace(/\.?0+$/, "")
      : priceBefore;
  return {
    quoteMethod: "aggregator",
    amountInAtoms: params.amountInAtoms,
    amountOutAtoms: quoted.outAmount,
    feeAtoms: BigInt(0),
    feeBps: 0,
    priceBefore,
    priceAfter,
    impactBps,
    amountOutAsset:
      params.quoteMint === WRAPPED_SOL_MINT
        ? "SOL"
        : params.quoteMint === USDC_MINT
          ? "USDC"
          : params.quoteMint,
  };
}

export async function aggregatorBuy(params: {
  mint: string;
  quoteMint: string;
  amountInAtoms: bigint;
  spotPrice: string;
}): Promise<AmmQuote | null> {
  const quoted = await jupiterQuote({
    inputMint: params.quoteMint,
    outputMint: params.mint,
    amountAtoms: params.amountInAtoms,
  });
  if (!quoted) {
    return null;
  }
  const priceBefore = params.spotPrice || "0";
  const impactBps = Math.round(Math.abs(quoted.priceImpactPct) * 100);
  const priceAfter =
    Number(priceBefore) > 0
      ? (Number(priceBefore) * (1 + impactBps / 10_000)).toFixed(18).replace(/\.?0+$/, "")
      : priceBefore;
  return {
    quoteMethod: "aggregator",
    amountInAtoms: params.amountInAtoms,
    amountOutAtoms: quoted.outAmount,
    feeAtoms: BigInt(0),
    feeBps: 0,
    priceBefore,
    priceAfter,
    impactBps,
    amountOutAsset:
      params.quoteMint === WRAPPED_SOL_MINT
        ? "SOL"
        : params.quoteMint === USDC_MINT
          ? "USDC"
          : params.quoteMint,
  };
}

export async function pickQuoteMethod(params: {
  venue: "dbc" | "damm-v2" | "generic" | "pumpfun-curve";
  mint: string;
  quoteMint: string;
  probeAtoms: bigint;
  hasReserves: boolean;
}): Promise<QuoteMethod> {
  if (params.venue === "dbc") return "dbc";
  if (params.venue === "damm-v2") return "damm-v2";
  const probes = [
    params.probeAtoms,
    params.probeAtoms * BigInt(1000),
    BigInt(1_000_000),
  ].filter((value, index, all) => value > BigInt(0) && all.indexOf(value) === index);
  for (const probe of probes) {
    const quoted = await jupiterQuote({
      inputMint: params.mint,
      outputMint: params.quoteMint || WRAPPED_SOL_MINT,
      amountAtoms: probe,
    });
    if (quoted) return "aggregator";
  }
  if (params.hasReserves) return "constant-product";
  return "aggregator";
}
