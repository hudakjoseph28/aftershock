/**
 * POST /v1/what-if identity. Calls the shared any-mint / any-pair resolver
 * and keeps only what-if pool pinning, reserve fill, and seller-market shape.
 */
import { PublicKey } from "@solana/web3.js";
import {
  DAMM_V2_PROGRAM_ID,
  DBC_PROGRAM_ID,
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "@/lib/live-token/constants";
import {
  lookupPair,
  orientedPool,
  type DiscoveredPool,
} from "@/lib/live-token/discover";
import { loadPoolState, mintInfo } from "@/lib/live-token/pool";
import {
  pumpfunPriceSol,
  readPumpfunCurveForMint,
} from "@/lib/live-token/pumpfun";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { ensureMainnet, withRpcRetry } from "@/lib/live-token/rpc";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import { failAs } from "./errors";
import type {
  ResolvedPool,
  ResolvedWhatIfMarket,
  WhatIfInputKind,
} from "./types";

function canonical(address: string): string | null {
  try {
    return new PublicKey(address).toBase58();
  } catch {
    return null;
  }
}

function quoteSymbol(mint: string, fallback?: string): string {
  if (mint === WRAPPED_SOL_MINT) return "SOL";
  if (mint === USDC_MINT) return "USDC";
  return fallback || "QUOTE";
}

function fromDiscovered(pool: DiscoveredPool, mint: string): ResolvedPool {
  const oriented = orientedPool(pool, mint);
  return {
    poolAddress: oriented.poolAddress,
    dex: oriented.dex,
    quoteMint: oriented.quoteMint,
    quoteSymbol: quoteSymbol(oriented.quoteMint, oriented.quoteSymbol),
    liquidityUsd: oriented.liquidityUsd,
    priceNative: oriented.priceNative,
    baseReserveUi: oriented.baseReserve,
    quoteReserveUi: oriented.quoteReserve,
    baseMint: mint,
  };
}

function primaryFromMarket(market: ResolvedLiveMarket): ResolvedPool {
  const discovered = market.discoveredPrimary
    ? fromDiscovered(market.discoveredPrimary, market.mint)
    : null;
  if (discovered && discovered.poolAddress === market.activePoolAddress) {
    return discovered;
  }
  const listed = market.pools.find(
    (pool) => pool.poolAddress === market.activePoolAddress,
  );
  return {
    poolAddress: market.activePoolAddress,
    dex: market.dex,
    quoteMint: market.quoteMint,
    quoteSymbol: quoteSymbol(market.quoteMint, market.quoteSymbol),
    liquidityUsd: listed ? Number(listed.liquidityUsd) || 0 : 0,
    priceNative: discovered?.priceNative,
    baseReserveUi: discovered?.baseReserveUi,
    quoteReserveUi: discovered?.quoteReserveUi,
    baseMint: market.mint,
  };
}

function poolsFromMarket(
  market: ResolvedLiveMarket,
  primary: ResolvedPool,
): ResolvedPool[] {
  const pools: ResolvedPool[] = market.pools.map((pool) => ({
    poolAddress: pool.poolAddress,
    dex: pool.dex,
    quoteMint: pool.quoteMint,
    quoteSymbol: quoteSymbol(pool.quoteMint),
    liquidityUsd: Number(pool.liquidityUsd) || 0,
    baseMint: market.mint,
  }));
  if (!pools.some((pool) => pool.poolAddress === primary.poolAddress)) {
    pools.unshift(primary);
  }
  return pools.map((pool) =>
    pool.poolAddress === primary.poolAddress ? { ...pool, ...primary } : pool,
  );
}

async function venueFromPoolOwner(
  poolAddress: string,
): Promise<"dbc" | "damm-v2" | undefined> {
  try {
    const info = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getAccountInfo(new PublicKey(poolAddress));
    });
    const owner = info?.owner.toBase58();
    if (owner === DBC_PROGRAM_ID) return "dbc";
    if (owner === DAMM_V2_PROGRAM_ID) return "damm-v2";
  } catch {
    return undefined;
  }
  return undefined;
}

async function fillMissingReserves(
  mint: string,
  pool: ResolvedPool,
): Promise<ResolvedPool> {
  if (pool.baseReserveUi && pool.quoteReserveUi) {
    return pool;
  }
  try {
    const looked = await lookupPair(pool.poolAddress);
    if (!looked) return pool;
    const filled = fromDiscovered(looked, mint);
    return {
      ...pool,
      priceNative: pool.priceNative ?? filled.priceNative,
      baseReserveUi: pool.baseReserveUi ?? filled.baseReserveUi,
      quoteReserveUi: pool.quoteReserveUi ?? filled.quoteReserveUi,
      liquidityUsd: pool.liquidityUsd || filled.liquidityUsd,
    };
  } catch {
    return pool;
  }
}

async function fillPumpReserves(
  mint: string,
  pool: ResolvedPool,
  decimals: number,
): Promise<ResolvedPool> {
  const dex = pool.dex.toLowerCase();
  if (dex !== "pumpfun-curve" && dex !== "pumpfun" && dex !== "pump-fun") {
    return pool;
  }
  if (pool.baseReserveUi && pool.quoteReserveUi) {
    return pool;
  }
  try {
    const curve = await readPumpfunCurveForMint(mint);
    if (!curve || curve.complete) return pool;
    if (curve.virtualTokenReserves <= BigInt(0) || curve.virtualSolReserves <= BigInt(0)) {
      return pool;
    }
    const baseUi = Number(curve.virtualTokenReserves) / 10 ** decimals;
    const quoteUi = Number(curve.virtualSolReserves) / 1e9;
    return {
      ...pool,
      poolAddress: pool.poolAddress || curve.curveAddress,
      dex: "pumpfun-curve",
      quoteMint: WRAPPED_SOL_MINT,
      quoteSymbol: "SOL",
      priceNative: pumpfunPriceSol(curve, decimals),
      baseReserveUi: String(baseUi),
      quoteReserveUi: String(quoteUi),
    };
  } catch {
    return pool;
  }
}

async function pinPool(
  market: ResolvedLiveMarket,
  pinnedPool: string,
): Promise<ResolvedPool | null> {
  const pin = canonical(pinnedPool) ?? pinnedPool;
  if (pin === market.activePoolAddress) {
    return primaryFromMarket(market);
  }
  const listed = market.pools.find((pool) => pool.poolAddress === pin);
  const looked = await lookupPair(pin);
  if (looked && (looked.baseMint === market.mint || looked.quoteMint === market.mint)) {
    return fromDiscovered(looked, market.mint);
  }
  if (listed) {
    return {
      poolAddress: listed.poolAddress,
      dex: listed.dex,
      quoteMint: listed.quoteMint,
      quoteSymbol: quoteSymbol(listed.quoteMint),
      liquidityUsd: Number(listed.liquidityUsd) || 0,
      baseMint: market.mint,
    };
  }
  return null;
}

function mapResolveError(error: {
  code: string;
  message: string;
  field?: string;
}): ReturnType<typeof failAs> {
  if (error.code === "invalid-request") {
    return failAs("invalid-request", error.message, error.field ?? "address");
  }
  if (error.code === "no-pool") {
    return failAs(
      "no-pool",
      error.message || "No pool or bonding curve found for this mint.",
      error.field ?? "address",
    );
  }
  return failAs(
    "unknown-address",
    error.message || "Address is not a Solana mint or pool.",
    error.field ?? "address",
  );
}

function liveMarketForPool(
  market: ResolvedLiveMarket,
  primary: ResolvedPool,
): ResolvedLiveMarket {
  return {
    ...market,
    activePoolAddress: primary.poolAddress,
    quoteMint: primary.quoteMint,
    quoteSymbol: primary.quoteSymbol,
    dex: primary.dex,
  };
}

export async function resolveWhatIfAddress(
  rawAddress: string,
  pinnedPool?: string,
): Promise<
  | { ok: true; value: ResolvedWhatIfMarket }
  | { ok: false; error: { code: string; message: string; field?: string } }
> {
  const resolved = await resolveLiveAddress(rawAddress);
  if (!resolved.ok) {
    return mapResolveError(resolved.error);
  }
  const market = resolved.value;

  let mintMeta;
  try {
    mintMeta = await mintInfo(market.mint);
  } catch {
    // The resolver already confirmed this mint. If the mint account read timed
    // out, fall back to the resolver's decimals and the pool state's supply
    // instead of reporting the address as unknown.
    let supply = BigInt(0);
    try {
      supply = (await loadPoolState(market)).supplyAtoms;
    } catch {
      supply = BigInt(0);
    }
    if (market.decimals === undefined || supply <= BigInt(0)) {
      return failAs(
        "unknown-address",
        "Address is not a Solana mint or pool.",
        "address",
      );
    }
    mintMeta = { decimals: market.decimals, supply };
  }

  let primary = primaryFromMarket(market);
  if (pinnedPool) {
    const pinned = await pinPool(market, pinnedPool);
    if (!pinned) {
      return failAs(
        "no-pool",
        "No pool or bonding curve found for this mint.",
        "poolAddress",
      );
    }
    primary = pinned;
  }
  primary = await fillPumpReserves(market.mint, primary, mintMeta.decimals);
  primary = await fillMissingReserves(market.mint, primary);

  // Curve pools (DBC / DAMM v2) often have no Dexscreener reserves or price.
  // Fill them from the pool state so the local constant-product fallback has
  // reserves and a spot price if the exact curve quote fails.
  if (
    (market.activeVenue === "dbc" || market.activeVenue === "damm-v2") &&
    (!primary.baseReserveUi ||
      !primary.quoteReserveUi ||
      primary.baseReserveUi === "0" ||
      primary.quoteReserveUi === "0" ||
      !primary.priceNative)
  ) {
    try {
      const state = await loadPoolState(liveMarketForPool(market, primary));
      primary = {
        ...primary,
        priceNative:
          primary.priceNative && Number(primary.priceNative) > 0
            ? primary.priceNative
            : state.pool.price,
        baseReserveUi:
          primary.baseReserveUi && primary.baseReserveUi !== "0"
            ? primary.baseReserveUi
            : state.pool.baseReserve,
        quoteReserveUi:
          primary.quoteReserveUi && primary.quoteReserveUi !== "0"
            ? primary.quoteReserveUi
            : state.pool.quoteReserve,
      };
    } catch {
      // Keep whatever the resolver already had.
    }
  }

  const meteoraVenue =
    market.activeVenue === "dbc" || market.activeVenue === "damm-v2"
      ? market.activeVenue
      : await venueFromPoolOwner(primary.poolAddress);

  const liveMarket: ResolvedLiveMarket = {
    ...market,
    activePoolAddress: primary.poolAddress,
    quoteMint: primary.quoteMint,
    quoteSymbol: primary.quoteSymbol,
    dex: primary.dex,
  };

  return {
    ok: true,
    value: {
      inputAddress: market.inputAddress,
      inputKind: market.inputKind as WhatIfInputKind,
      mint: market.mint,
      name: market.name,
      symbol: market.symbol,
      decimals: mintMeta.decimals,
      supplyAtoms: mintMeta.supply,
      primaryPool: primary,
      pools: poolsFromMarket(market, primary),
      sources: market.sources.length > 0 ? market.sources : ["rpc"],
      meteoraVenue,
      liveMarket,
    },
  };
}
