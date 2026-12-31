import { formatUiAmount } from "@/lib/drydock/amounts";
import { loadLiveSession } from "@/lib/drydock/live";
import { cloneSession, currentPrice, executeTrade } from "@/lib/drydock/session";
import { atomsToUi, uiNumberToDecimal } from "@/lib/live-token/amounts";
import { loadSolUsd } from "@/lib/live-token/usd";
import { withDeadline } from "@/lib/engine/deadline";
import {
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "@/lib/live-token/constants";
import { mintInfo } from "@/lib/live-token/pool";
import { fetchJson } from "@/lib/live-token/rpc";
import {
  constantProductSell,
  feeBpsForDex,
  parseUiToAtoms,
  priceFromReserves,
} from "./math";
import type {
  ResolvedWhatIfMarket,
  WhatIfQuoteMethod,
} from "./types";

const JUPITER_QUOTE = "https://lite-api.jup.ag/swap/v1/quote";

export interface SellQuote {
  quoteMethod: WhatIfQuoteMethod;
  quoteMint: string;
  quoteAsset: string;
  quoteDecimals: number;
  amountInAtoms: bigint;
  amountOutAtoms: bigint;
  priceBefore: string;
  priceAfter: string;
}

function quoteAssetOf(mint: string, symbol?: string): string {
  if (mint === WRAPPED_SOL_MINT) return "SOL";
  if (mint === USDC_MINT) return "USDC";
  return symbol || "QUOTE";
}

async function quoteDecimalsOf(mint: string): Promise<number> {
  if (mint === WRAPPED_SOL_MINT) return 9;
  if (mint === USDC_MINT) return 6;
  try {
    return (await mintInfo(mint)).decimals;
  } catch {
    return 9;
  }
}

async function quoteMeteoraSell(
  market: ResolvedWhatIfMarket,
  amountInAtoms: bigint,
): Promise<SellQuote | null> {
  if (!market.meteoraVenue) return null;
  try {
    const live = await loadLiveSession(market.mint, 300, 1);
    const session = cloneSession(live.session);
    const priceBefore = currentPrice(session);
    session.holders.push({
      id: "what-if-seller",
      kind: "custom",
      label: "What-if seller",
      tokenAmount: formatUiAmount(session.totalSupplyAtoms, session.baseDecimals),
      supplyShareBps: 10_000,
      walletCount: 1,
      isPoolInventory: false,
    });
    const fill = executeTrade(
      session,
      "what-if-seller",
      "sell",
      undefined,
      formatUiAmount(amountInAtoms, session.baseDecimals),
    );
    const quoteMint = session.quoteMint;
    const amountOutAtoms = parseUiToAtoms(fill.amountOut, session.quoteDecimals);
    return {
      quoteMethod: market.meteoraVenue,
      quoteMint,
      quoteAsset: quoteAssetOf(quoteMint),
      quoteDecimals: session.quoteDecimals,
      amountInAtoms,
      amountOutAtoms,
      priceBefore,
      priceAfter: fill.priceImpact.priceAfter,
    };
  } catch {
    return null;
  }
}

async function quoteAggregatorSell(
  market: ResolvedWhatIfMarket,
  amountInAtoms: bigint,
): Promise<SellQuote | null> {
  const quoteMint = market.primaryPool.quoteMint || WRAPPED_SOL_MINT;
  const quoteDecimals = await quoteDecimalsOf(quoteMint);
  const url =
    `${JUPITER_QUOTE}?inputMint=${market.mint}` +
    `&outputMint=${quoteMint}` +
    `&amount=${amountInAtoms.toString()}` +
    `&slippageBps=50`;
  try {
    const response = await fetchJson(url, { timeoutMs: 4_000 });
    if (response.status !== 200 || !response.body || typeof response.body !== "object") {
      return null;
    }
    const body = response.body as { outAmount?: string; error?: string };
    if (!body.outAmount || body.error) return null;
    const amountOutAtoms = BigInt(body.outAmount);
    if (amountOutAtoms <= BigInt(0)) return null;

    const after = await afterPriceFromPool(market, amountInAtoms, amountOutAtoms);
    const priceBefore =
      market.primaryPool.priceNative ||
      (amountInAtoms > BigInt(0)
        ? String(
            Number(atomsToUi(amountOutAtoms, quoteDecimals)) /
              Number(atomsToUi(amountInAtoms, market.decimals)),
          )
        : "0");
    return {
      quoteMethod: "aggregator",
      quoteMint,
      quoteAsset: quoteAssetOf(quoteMint, market.primaryPool.quoteSymbol),
      quoteDecimals,
      amountInAtoms,
      amountOutAtoms,
      priceBefore,
      priceAfter: after ?? priceBefore,
    };
  } catch {
    return null;
  }
}

async function afterPriceFromPool(
  market: ResolvedWhatIfMarket,
  amountInAtoms: bigint,
  amountOutAtoms: bigint,
): Promise<string | null> {
  const reserves = poolReserves(market);
  if (!reserves) {
    const soldUi = Number(atomsToUi(amountInAtoms, market.decimals));
    const outUi = Number(atomsToUi(amountOutAtoms, reservesQuoteDecimals(market)));
    if (soldUi > 0 && Number.isFinite(outUi)) {
      return String(outUi / soldUi);
    }
    return null;
  }
  const sold = constantProductSell({
    baseReserveAtoms: reserves.base,
    quoteReserveAtoms: reserves.quote,
    amountInAtoms,
    feeBps: feeBpsForDex(market.primaryPool.dex),
  });
  if (!sold) return null;
  return priceFromReserves(
    sold.quoteAfter,
    sold.baseAfter,
    reserves.quoteDecimals,
    market.decimals,
  );
}

function reservesQuoteDecimals(market: ResolvedWhatIfMarket): number {
  return market.primaryPool.quoteMint === USDC_MINT ? 6 : 9;
}

function poolReserves(market: ResolvedWhatIfMarket): {
  base: bigint;
  quote: bigint;
  quoteDecimals: number;
} | null {
  const pool = market.primaryPool;
  if (!pool.baseReserveUi || !pool.quoteReserveUi) return null;
  const quoteDecimals = pool.quoteMint === USDC_MINT ? 6 : 9;
  const base = parseUiToAtoms(pool.baseReserveUi, market.decimals);
  const quote = parseUiToAtoms(pool.quoteReserveUi, quoteDecimals);
  if (base <= BigInt(0) || quote <= BigInt(0)) return null;
  return { base, quote, quoteDecimals };
}

async function quoteConstantProductSell(
  market: ResolvedWhatIfMarket,
  amountInAtoms: bigint,
): Promise<SellQuote | null> {
  const reserves = poolReserves(market);
  if (!reserves) return null;
  const sold = constantProductSell({
    baseReserveAtoms: reserves.base,
    quoteReserveAtoms: reserves.quote,
    amountInAtoms,
    feeBps: feeBpsForDex(market.primaryPool.dex),
  });
  if (!sold) return null;
  const quoteMint = market.primaryPool.quoteMint;
  return {
    quoteMethod: "constant-product",
    quoteMint,
    quoteAsset: quoteAssetOf(quoteMint, market.primaryPool.quoteSymbol),
    quoteDecimals: reserves.quoteDecimals,
    amountInAtoms,
    amountOutAtoms: sold.amountOutAtoms,
    priceBefore: priceFromReserves(
      reserves.quote,
      reserves.base,
      reserves.quoteDecimals,
      market.decimals,
    ),
    priceAfter: priceFromReserves(
      sold.quoteAfter,
      sold.baseAfter,
      reserves.quoteDecimals,
      market.decimals,
    ),
  };
}

function spotPriceOf(market: ResolvedWhatIfMarket): number {
  const price = Number(market.primaryPool.priceNative);
  if (Number.isFinite(price) && price > 0) return price;
  const poolPrice = Number(market.liveMarket?.discoveredPrimary?.priceNative);
  return Number.isFinite(poolPrice) && poolPrice > 0 ? poolPrice : 0;
}

/**
 * Last-resort local estimate when neither the aggregator nor pool reserves can
 * price the sell. Uses the constant-product curve implied by the deepest
 * pool's USD liquidity and the spot price:
 *   quote reserve ~= liquidityUsd / 2 / quoteUsd, base reserve = quote / price.
 * Without liquidity, the sell is priced at spot with no impact. Always labeled
 * constant-product so the caller knows it is an estimate.
 */
async function quoteEstimatedSell(
  market: ResolvedWhatIfMarket,
  amountInAtoms: bigint,
): Promise<SellQuote | null> {
  const spot = spotPriceOf(market);
  if (spot <= 0) {
    // No price anywhere: still answer (zero proceeds, no move) instead of 502.
    const quoteMint = market.primaryPool.quoteMint || WRAPPED_SOL_MINT;
    return {
      quoteMethod: "constant-product",
      quoteMint,
      quoteAsset: quoteAssetOf(quoteMint, market.primaryPool.quoteSymbol),
      quoteDecimals: quoteMint === USDC_MINT ? 6 : 9,
      amountInAtoms,
      amountOutAtoms: BigInt(0),
      priceBefore: "0",
      priceAfter: "0",
    };
  }
  const quoteMint = market.primaryPool.quoteMint || WRAPPED_SOL_MINT;
  const quoteDecimals = quoteMint === USDC_MINT ? 6 : 9;
  const liquidityUsd = Number(market.primaryPool.liquidityUsd) || 0;
  let quoteUsd = quoteMint === USDC_MINT ? 1 : 0;
  if (quoteUsd === 0) {
    try {
      quoteUsd = Number(await loadSolUsd()) || 0;
    } catch {
      quoteUsd = 0;
    }
  }
  const spotText = uiNumberToDecimal(spot);
  if (liquidityUsd > 0 && quoteUsd > 0) {
    const quoteReserveUi = liquidityUsd / 2 / quoteUsd;
    const baseReserveUi = quoteReserveUi / spot;
    const base = parseUiToAtoms(baseReserveUi.toFixed(Math.min(market.decimals, 9)), market.decimals);
    const quote = parseUiToAtoms(quoteReserveUi.toFixed(Math.min(quoteDecimals, 9)), quoteDecimals);
    const sold = constantProductSell({
      baseReserveAtoms: base,
      quoteReserveAtoms: quote,
      amountInAtoms,
      feeBps: feeBpsForDex(market.primaryPool.dex),
    });
    if (sold) {
      return {
        quoteMethod: "constant-product",
        quoteMint,
        quoteAsset: quoteAssetOf(quoteMint, market.primaryPool.quoteSymbol),
        quoteDecimals,
        amountInAtoms,
        amountOutAtoms: sold.amountOutAtoms,
        priceBefore: spotText,
        priceAfter: priceFromReserves(
          sold.quoteAfter,
          sold.baseAfter,
          quoteDecimals,
          market.decimals,
        ),
      };
    }
  }
  const soldUi = Number(atomsToUi(amountInAtoms, market.decimals));
  const outUi = soldUi * spot;
  const outAtoms = parseUiToAtoms(
    outUi.toFixed(Math.min(quoteDecimals, 9)),
    quoteDecimals,
  );
  return {
    quoteMethod: "constant-product",
    quoteMint,
    quoteAsset: quoteAssetOf(quoteMint, market.primaryPool.quoteSymbol),
    quoteDecimals,
    amountInAtoms,
    amountOutAtoms: outAtoms,
    priceBefore: spotText,
    priceAfter: spotText,
  };
}

export async function quoteWhatIfSell(
  market: ResolvedWhatIfMarket,
  amountInAtoms: bigint,
): Promise<SellQuote | null> {
  if (amountInAtoms <= BigInt(0)) {
    return null;
  }
  const dex = market.primaryPool.dex.toLowerCase();
  const curveVenue =
    market.meteoraVenue === "dbc" ||
    dex.includes("pumpfun") ||
    dex.includes("pump.fun");

  // DBC / DAMM v2: exact local curve math first.
  if (market.meteoraVenue) {
    const exact = await withDeadline(
      quoteMeteoraSell(market, amountInAtoms),
      6_000,
      null,
    );
    if (exact && exact.amountOutAtoms > BigInt(0)) return exact;
  }

  // Pump.fun curve: constant-product on virtual reserves, no aggregator.
  if (dex.includes("pumpfun") || dex.includes("pump.fun")) {
    const local = await quoteConstantProductSell(market, amountInAtoms);
    if (local) return local;
  }

  if (!curveVenue || !market.meteoraVenue) {
    const aggregator = await quoteAggregatorSell(market, amountInAtoms);
    if (aggregator) return aggregator;
  }

  const local = await quoteConstantProductSell(market, amountInAtoms);
  if (local) return local;

  return quoteEstimatedSell(market, amountInAtoms);
}
