import { BN } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { formatUiAmount } from "@/lib/drydock/amounts";
import {
  liveDbcPool,
  poolConfigFromLive,
  quoteDbcSwap,
} from "@/lib/drydock/dbc";
import { quoteDammSwap } from "@/lib/drydock/damm";
import { loadLiveSession } from "@/lib/drydock/live";
import { cloneSession, currentPrice, executeTrade } from "@/lib/drydock/session";
import { getDammClient, getDbcClient } from "@/lib/live-token/clients";
import { ensureMainnet } from "@/lib/live-token/rpc";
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
  constantProductBuy,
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

async function quoteMeteoraPoolDirect(
  market: ResolvedWhatIfMarket,
  amountInAtoms: bigint,
): Promise<SellQuote | null> {
  if (!market.meteoraVenue) return null;
  try {
    const connection = await ensureMainnet();
    if (market.meteoraVenue === "dbc") {
      const client = await getDbcClient();
      const pool = await client.state.getPool(market.primaryPool.poolAddress);
      if (!pool) return null;
      const configAddress = pool.poolState.config.toBase58();
      const config = await client.state.getPoolConfig(configAddress);
      if (!config) return null;
      const quoteMint = config.quoteMint.toBase58();
      const quoteDecimals = await quoteDecimalsOf(quoteMint);
      const currentPoint =
        config.activationType === 0
          ? new BN(await connection.getSlot())
          : new BN(Math.floor(Date.now() / 1000));
      const quoted = quoteDbcSwap({
        pool: liveDbcPool(pool),
        config: poolConfigFromLive(config),
        side: "sell",
        amountIn: amountInAtoms,
        currentPoint,
        baseDecimals: market.decimals,
        quoteDecimals,
      });
      if (quoted.amountOut <= BigInt(0)) return null;
      return {
        quoteMethod: "dbc",
        quoteMint,
        quoteAsset: quoteAssetOf(quoteMint),
        quoteDecimals,
        amountInAtoms,
        amountOutAtoms: quoted.amountOut,
        priceBefore: quoted.priceBefore,
        priceAfter: quoted.priceAfter,
      };
    }
    const damm = await getDammClient();
    const pool = await damm.fetchPoolState(
      new PublicKey(market.primaryPool.poolAddress),
    );
    const tokenA = pool.tokenAMint.toBase58();
    const quoteMint =
      tokenA === market.mint
        ? pool.tokenBMint.toBase58()
        : pool.tokenAMint.toBase58();
    const quoteDecimals = await quoteDecimalsOf(quoteMint);
    const currentPoint =
      pool.activationType === 0
        ? new BN(await connection.getSlot())
        : new BN(Math.floor(Date.now() / 1000));
    const quoted = quoteDammSwap({
      pool,
      side: "sell",
      amountIn: amountInAtoms,
      currentPoint,
      baseDecimals: market.decimals,
      quoteDecimals,
    });
    if (quoted.amountOut <= BigInt(0)) return null;
    return {
      quoteMethod: "damm-v2",
      quoteMint,
      quoteAsset: quoteAssetOf(quoteMint),
      quoteDecimals,
      amountInAtoms,
      amountOutAtoms: quoted.amountOut,
      priceBefore: quoted.priceBefore,
      priceAfter: quoted.priceAfter,
    };
  } catch {
    return null;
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
    if (session.venue === "dbc" || session.venue === "damm-v2") {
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
    }
  } catch {
    // Fall through to a pool-account quote when the shared session is generic.
  }
  return quoteMeteoraPoolDirect(market, amountInAtoms);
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
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchJson(url, { timeoutMs: 4_000 });
      if (response.status !== 200 || !response.body || typeof response.body !== "object") {
        continue;
      }
      const body = response.body as { outAmount?: string; error?: string };
      if (!body.outAmount || body.error) continue;
      const amountOutAtoms = BigInt(body.outAmount);
      if (amountOutAtoms <= BigInt(0)) continue;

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
      // Retry a transient aggregator miss before falling through.
    }
  }
  return null;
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

export interface WorkingPool {
  base: bigint;
  quote: bigint;
  quoteDecimals: number;
  feeBps: number;
}

export interface SequentialChunkFill {
  soldAtoms: bigint;
  quoteOutAtoms: bigint;
  organicBuyQuoteAtoms: bigint;
  priceAfter: string;
}

export interface SequentialSellResult {
  quoteMethod: WhatIfQuoteMethod;
  quoteMint: string;
  quoteAsset: string;
  quoteDecimals: number;
  priceBefore: string;
  priceAfter: string;
  amountOutAtoms: bigint;
  chunks: SequentialChunkFill[];
}

export function readWorkingPool(market: ResolvedWhatIfMarket): WorkingPool | null {
  const reserves = poolReserves(market);
  if (!reserves) return null;
  return {
    ...reserves,
    feeBps: feeBpsForDex(market.primaryPool.dex),
  };
}

function uiFromAtoms(atoms: bigint, decimals: number): string {
  return atomsToUi(atoms, decimals);
}

async function simulateMeteoraSequential(
  market: ResolvedWhatIfMarket,
  chunkAtoms: bigint[],
  organicBuyQuoteAtoms: bigint,
): Promise<SequentialSellResult | null> {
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
    const chunks: SequentialChunkFill[] = [];
    let amountOutAtoms = BigInt(0);
    let priceAfter = priceBefore;
    for (const soldAtoms of chunkAtoms) {
      let quoteOutAtoms = BigInt(0);
      if (soldAtoms > BigInt(0)) {
        const fill = executeTrade(
          session,
          "what-if-seller",
          "sell",
          undefined,
          formatUiAmount(soldAtoms, session.baseDecimals),
        );
        quoteOutAtoms = parseUiToAtoms(fill.amountOut, session.quoteDecimals);
        priceAfter = fill.priceImpact.priceAfter;
      }
      if (organicBuyQuoteAtoms > BigInt(0)) {
        try {
          const buy = executeTrade(
            session,
            "what-if-organic",
            "buy",
            formatUiAmount(organicBuyQuoteAtoms, session.quoteDecimals),
          );
          priceAfter = buy.priceImpact.priceAfter;
        } catch {
          // Keep the post-sell price when the organic buy cannot fill.
        }
      }
      amountOutAtoms += quoteOutAtoms;
      chunks.push({
        soldAtoms,
        quoteOutAtoms,
        organicBuyQuoteAtoms,
        priceAfter,
      });
    }
    return {
      quoteMethod: market.meteoraVenue,
      quoteMint: session.quoteMint,
      quoteAsset: quoteAssetOf(session.quoteMint),
      quoteDecimals: session.quoteDecimals,
      priceBefore,
      priceAfter,
      amountOutAtoms,
      chunks,
    };
  } catch {
    return null;
  }
}

function simulateConstantProductSequential(
  market: ResolvedWhatIfMarket,
  chunkAtoms: bigint[],
  organicBuyQuoteAtoms: bigint,
  quoteMethod: WhatIfQuoteMethod,
): SequentialSellResult | null {
  const pool = readWorkingPool(market);
  if (!pool) return null;
  let base = pool.base;
  let quote = pool.quote;
  const priceBefore = priceFromReserves(
    quote,
    base,
    pool.quoteDecimals,
    market.decimals,
  );
  const chunks: SequentialChunkFill[] = [];
  let amountOutAtoms = BigInt(0);
  let priceAfter = priceBefore;
  for (const soldAtoms of chunkAtoms) {
    let quoteOutAtoms = BigInt(0);
    if (soldAtoms > BigInt(0)) {
      const sold = constantProductSell({
        baseReserveAtoms: base,
        quoteReserveAtoms: quote,
        amountInAtoms: soldAtoms,
        feeBps: pool.feeBps,
      });
      if (!sold) return null;
      quoteOutAtoms = sold.amountOutAtoms;
      base = sold.baseAfter;
      quote = sold.quoteAfter;
      priceAfter = priceFromReserves(
        quote,
        base,
        pool.quoteDecimals,
        market.decimals,
      );
    }
    if (organicBuyQuoteAtoms > BigInt(0)) {
      const bought = constantProductBuy({
        baseReserveAtoms: base,
        quoteReserveAtoms: quote,
        amountInAtoms: organicBuyQuoteAtoms,
        feeBps: pool.feeBps,
      });
      if (bought) {
        base = bought.baseAfter;
        quote = bought.quoteAfter;
        priceAfter = priceFromReserves(
          quote,
          base,
          pool.quoteDecimals,
          market.decimals,
        );
      }
    }
    amountOutAtoms += quoteOutAtoms;
    chunks.push({
      soldAtoms,
      quoteOutAtoms,
      organicBuyQuoteAtoms,
      priceAfter,
    });
  }
  const quoteMint = market.primaryPool.quoteMint;
  return {
    quoteMethod,
    quoteMint,
    quoteAsset: quoteAssetOf(quoteMint, market.primaryPool.quoteSymbol),
    quoteDecimals: pool.quoteDecimals,
    priceBefore,
    priceAfter,
    amountOutAtoms,
    chunks,
  };
}

function splitHeaderQuote(
  header: SellQuote,
  chunkAtoms: bigint[],
  organicBuyQuoteAtoms: bigint,
): SequentialSellResult {
  const total = chunkAtoms.reduce((sum, row) => sum + row, BigInt(0));
  const before = Number(header.priceBefore);
  const after = Number(header.priceAfter);
  const chunks: SequentialChunkFill[] = [];
  let allocated = BigInt(0);
  for (let i = 0; i < chunkAtoms.length; i += 1) {
    const soldAtoms = chunkAtoms[i];
    const last = i === chunkAtoms.length - 1;
    const quoteOutAtoms = last
      ? header.amountOutAtoms - allocated
      : total > BigInt(0)
        ? (header.amountOutAtoms * soldAtoms) / total
        : BigInt(0);
    allocated += quoteOutAtoms;
    const progress = (i + 1) / chunkAtoms.length;
    const walked =
      Number.isFinite(before) && Number.isFinite(after)
        ? before + (after - before) * progress
        : after;
    const recovered =
      organicBuyQuoteAtoms > BigInt(0) && Number.isFinite(walked) && Number.isFinite(before)
        ? walked + (before - walked) * 0.15
        : walked;
    chunks.push({
      soldAtoms,
      quoteOutAtoms,
      organicBuyQuoteAtoms,
      priceAfter: uiNumberToDecimal(recovered),
    });
  }
  return {
    quoteMethod: header.quoteMethod,
    quoteMint: header.quoteMint,
    quoteAsset: header.quoteAsset,
    quoteDecimals: header.quoteDecimals,
    priceBefore: header.priceBefore,
    priceAfter: chunks.at(-1)?.priceAfter ?? header.priceAfter,
    amountOutAtoms: header.amountOutAtoms,
    chunks,
  };
}

export async function simulateSequentialSells(
  market: ResolvedWhatIfMarket,
  chunkAtoms: bigint[],
  organicBuyQuoteUi: number,
): Promise<SequentialSellResult | null> {
  const total = chunkAtoms.reduce((sum, row) => sum + row, BigInt(0));
  if (total <= BigInt(0)) return null;
  const header = await quoteWhatIfSell(market, total);
  if (!header) return null;
  const organicBuyQuoteAtoms =
    organicBuyQuoteUi > 0
      ? parseUiToAtoms(organicBuyQuoteUi.toFixed(Math.min(header.quoteDecimals, 8)), header.quoteDecimals)
      : BigInt(0);

  const dex = market.primaryPool.dex.toLowerCase();
  const meteoraPool =
    dex === "dbc" ||
    dex === "damm-v2" ||
    dex.includes("meteora") ||
    dex.includes("bags") ||
    market.inputKind === "dbc-pool" ||
    market.inputKind === "dbc-config" ||
    market.inputKind === "damm-v2-pool";

  if (market.meteoraVenue && meteoraPool) {
    const exact = await withDeadline(
      simulateMeteoraSequential(
        market,
        chunkAtoms,
        organicBuyQuoteAtoms,
      ),
      6_000,
      null,
    );
    if (exact) return exact;
  }

  const walked = simulateConstantProductSequential(
    market,
    chunkAtoms,
    organicBuyQuoteAtoms,
    header.quoteMethod,
  );
  if (walked) {
    const from = Number(walked.priceBefore);
    const to = Number(header.priceBefore);
    const scale = from > 0 && to > 0 ? to / from : 1;
    const rebase = (price: string) =>
      scale === 1 ? price : uiNumberToDecimal(Number(price) * scale);
    return {
      ...walked,
      quoteMethod: header.quoteMethod,
      quoteMint: header.quoteMint,
      quoteAsset: header.quoteAsset,
      quoteDecimals: header.quoteDecimals,
      priceBefore: header.priceBefore,
      priceAfter: rebase(walked.priceAfter),
      chunks: walked.chunks.map((chunk) => ({
        ...chunk,
        priceAfter: rebase(chunk.priceAfter),
      })),
    };
  }

  return splitHeaderQuote(header, chunkAtoms, organicBuyQuoteAtoms);
}

export function quoteAtomsToUi(atoms: bigint, decimals: number): string {
  return uiFromAtoms(atoms, decimals);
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
