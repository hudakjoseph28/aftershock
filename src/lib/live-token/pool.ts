import { PublicKey } from "@solana/web3.js";
import {
  getPriceFromSqrtPrice,
  TokenDecimal,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getPriceFromSqrtPrice as getDammPriceFromSqrtPrice } from "@meteora-ag/cp-amm-sdk";
import type { PoolState } from "./contract";
import { atomsToUi, curveProgressBps, decimalToUi } from "./amounts";
import {
  POOL_CACHE_MS,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WRAPPED_SOL_MINT,
} from "./constants";
import { readCache, readFreshCache, writeCache } from "./cache";
import { getDammClient, getDbcClient } from "./clients";
import { ensureMainnet, withRpcRetry } from "./rpc";
import type { ResolvedLiveMarket, SectionFreshness } from "./types";
import { lookupPair, orientedPool } from "./discover";
import {
  pumpfunPriceSol,
  readPumpfunCurveAccount,
  readPumpfunCurveForMint,
} from "./pumpfun";

export interface LoadedPool {
  pool: PoolState;
  decimals: number;
  supplyAtoms: bigint;
  quoteDecimals: number;
  freshness: SectionFreshness;
}

const mintInfoGlobal = globalThis as typeof globalThis & {
  __aftershockMintInfoCache?: Map<
    string,
    { decimals: number; supply: bigint; programId: PublicKey }
  >;
};
const mintInfoCache =
  mintInfoGlobal.__aftershockMintInfoCache ??
  new Map<string, { decimals: number; supply: bigint; programId: PublicKey }>();
mintInfoGlobal.__aftershockMintInfoCache = mintInfoCache;

async function mintInfo(mint: string): Promise<{
  decimals: number;
  supply: bigint;
  programId: PublicKey;
}> {
  // Mint decimals never change and supply changes slowly; caching avoids a
  // failing what-if when one getAccountInfo times out.
  const cachedMint = mintInfoCache.get(mint);
  if (cachedMint) return cachedMint;
  const key = new PublicKey(mint);
  const account = await withRpcRetry(async () =>
    (await ensureMainnet()).getAccountInfo(key),
  );
  if (!account) {
    throw new Error(`Mint ${mint} was not found.`);
  }
  const programId = account.owner;
  if (
    programId.toBase58() !== TOKEN_PROGRAM_ID &&
    programId.toBase58() !== TOKEN_2022_PROGRAM_ID
  ) {
    throw new Error(`Account ${mint} is not a token mint.`);
  }
  // SPL Mint layout: mintAuthorityOption u32 + mintAuthority 32 + supply u64 + decimals u8.
  const data = account.data;
  if (data.length < 82) {
    throw new Error(`Account ${mint} is not a token mint.`);
  }
  const mintResult = {
    decimals: data.readUInt8(44),
    supply: data.readBigUInt64LE(36),
    programId,
  };
  mintInfoCache.set(mint, mintResult);
  return mintResult;
}

function asTokenDecimal(decimals: number): TokenDecimal {
  if (decimals === 6) return TokenDecimal.SIX;
  if (decimals === 7) return TokenDecimal.SEVEN;
  if (decimals === 8) return TokenDecimal.EIGHT;
  if (decimals === 9) return TokenDecimal.NINE;
  return decimals as TokenDecimal;
}

async function loadDbcPool(market: ResolvedLiveMarket): Promise<LoadedPool> {
  if (!market.dbcPoolAddress || !market.dbcConfigAddress) {
    throw new Error("DBC pool address is missing.");
  }
  const client = await getDbcClient();
  const pool = await client.state.getPool(market.dbcPoolAddress);
  const config = await client.state.getPoolConfig(market.dbcConfigAddress);
  if (!pool || !config) {
    throw new Error("DBC pool or config could not be decoded.");
  }
  const state = pool.poolState;
  const base = await mintInfo(state.baseMint.toBase58());
  const quote = await mintInfo(config.quoteMint.toBase58());
  const price = getPriceFromSqrtPrice(
    state.sqrtPrice,
    asTokenDecimal(base.decimals),
    quote.decimals,
  );
  const quoteReserve = BigInt(state.quoteReserve.toString());
  const threshold = BigInt(config.migrationQuoteThreshold.toString());
  const loaded: PoolState = {
    poolAddress: market.dbcPoolAddress ?? market.activePoolAddress,
    configAddress: market.dbcConfigAddress ?? "",
    baseMint: state.baseMint.toBase58(),
    quoteMint: config.quoteMint.toBase58(),
    sqrtPrice: state.sqrtPrice.toString(),
    price: decimalToUi(price),
    quoteReserve: atomsToUi(quoteReserve, quote.decimals),
    baseReserve: atomsToUi(BigInt(state.baseReserve.toString()), base.decimals),
    migrationQuoteThreshold: atomsToUi(threshold, quote.decimals),
    curveProgressBps: curveProgressBps(quoteReserve, threshold),
    migrated: false,
  };
  return {
    pool: loaded,
    decimals: base.decimals,
    supplyAtoms: base.supply,
    quoteDecimals: quote.decimals,
    freshness: {
      status: "ok",
      fetchedAtUnix: Math.floor(Date.now() / 1000),
      source: "dbc-rpc",
    },
  };
}

async function loadDammPool(market: ResolvedLiveMarket): Promise<LoadedPool> {
  if (!market.dammV2PoolAddress) {
    throw new Error("DAMM v2 pool address is missing.");
  }
  const damm = await getDammClient();
  const pool = await damm.fetchPoolState(new PublicKey(market.dammV2PoolAddress));
  const baseMint = market.mint;
  const tokenA = pool.tokenAMint.toBase58();
  const tokenB = pool.tokenBMint.toBase58();
  const quoteMint = tokenA === baseMint ? tokenB : tokenA;
  const base = await mintInfo(baseMint);
  const quote = await mintInfo(quoteMint);
  const priceAPerB = getDammPriceFromSqrtPrice(
    pool.sqrtPrice,
    tokenA === baseMint ? base.decimals : quote.decimals,
    tokenA === baseMint ? quote.decimals : base.decimals,
  );
  const price =
    tokenA === baseMint
      ? priceAPerB
      : priceAPerB.eq(0)
        ? priceAPerB
        : priceAPerB.pow(-1);

  const baseAmount =
    tokenA === baseMint
      ? BigInt(pool.tokenAAmount.toString())
      : BigInt(pool.tokenBAmount.toString());
  const quoteAmount =
    tokenA === baseMint
      ? BigInt(pool.tokenBAmount.toString())
      : BigInt(pool.tokenAAmount.toString());

  let thresholdUi = "0";
  if (market.dbcConfigAddress) {
    const dbc = await getDbcClient();
    const config = await dbc.state.getPoolConfig(market.dbcConfigAddress);
    if (config) {
      thresholdUi = atomsToUi(
        BigInt(config.migrationQuoteThreshold.toString()),
        quote.decimals,
      );
    }
  }

  market.dammBaseVault =
    tokenA === baseMint
      ? pool.tokenAVault.toBase58()
      : pool.tokenBVault.toBase58();
  market.dammQuoteVault =
    tokenA === baseMint
      ? pool.tokenBVault.toBase58()
      : pool.tokenAVault.toBase58();

  const loaded: PoolState = {
    poolAddress: market.dammV2PoolAddress ?? market.activePoolAddress,
    configAddress: market.dbcConfigAddress ?? market.dammV2PoolAddress,
    baseMint,
    quoteMint,
    sqrtPrice: pool.sqrtPrice.toString(),
    price: decimalToUi(price),
    quoteReserve: atomsToUi(quoteAmount, quote.decimals),
    baseReserve: atomsToUi(baseAmount, base.decimals),
    migrationQuoteThreshold: thresholdUi,
    curveProgressBps: 10_000,
    migrated: true,
    dammV2PoolAddress: market.dammV2PoolAddress,
  };
  return {
    pool: loaded,
    decimals: base.decimals,
    supplyAtoms: base.supply,
    quoteDecimals: quote.decimals,
    freshness: {
      status: "ok",
      fetchedAtUnix: Math.floor(Date.now() / 1000),
      source: "damm-v2-rpc",
    },
  };
}

async function loadGenericPool(market: ResolvedLiveMarket): Promise<LoadedPool> {
  const base = await mintInfo(market.mint);
  const quoteMint = market.quoteMint || WRAPPED_SOL_MINT;
  let quoteDecimals = quoteMint === WRAPPED_SOL_MINT ? 9 : 6;
  try {
    quoteDecimals = (await mintInfo(quoteMint)).decimals;
  } catch {
    // Keep the SOL/USDC default when the quote mint cannot be read.
  }

  let price = "0";
  let baseReserve = "0";
  let quoteReserve = "0";
  let source = "dexscreener";

  if (market.activeVenue === "pumpfun-curve") {
    const curve =
      (await readPumpfunCurveAccount(market.activePoolAddress)) ??
      (await readPumpfunCurveForMint(market.mint));
    if (!curve) {
      throw new Error("Pump.fun bonding curve could not be read.");
    }
    baseReserve = atomsToUi(curve.virtualTokenReserves, base.decimals);
    quoteReserve = atomsToUi(curve.virtualSolReserves, 9);
    price = pumpfunPriceSol(curve, base.decimals);
    source = "pumpfun-curve";
  } else {
    const discovered =
      market.discoveredPrimary ??
      orientedPool(
        (await lookupPair(market.activePoolAddress)) ?? {
          poolAddress: market.activePoolAddress,
          dex: market.dex,
          baseMint: market.mint,
          quoteMint,
          liquidityUsd: 0,
          source: "dexscreener",
        },
        market.mint,
      );
    price = discovered.priceNative || "0";
    baseReserve = discovered.baseReserve || "0";
    quoteReserve = discovered.quoteReserve || "0";
    source = discovered.source;
    if (
      (baseReserve === "0" || quoteReserve === "0" || price === "0")
    ) {
      const gecko = await lookupPair(market.activePoolAddress);
      if (gecko) {
        const oriented = orientedPool(gecko, market.mint);
        price = price === "0" ? oriented.priceNative || price : price;
        if (oriented.baseReserve && baseReserve === "0") {
          baseReserve = oriented.baseReserve;
        }
        if (oriented.quoteReserve && quoteReserve === "0") {
          quoteReserve = oriented.quoteReserve;
        }
        if (
          (baseReserve === "0" || quoteReserve === "0") &&
          oriented.liquidityUsd > 0 &&
          Number(price) > 0
        ) {
          if (quoteReserve === "0") {
            quoteReserve = String(oriented.liquidityUsd / 2);
          }
          if (baseReserve === "0" && Number(price) > 0) {
            baseReserve = String(Number(quoteReserve) / Number(price));
          }
        }
        source = oriented.source;
      }
    }
  }

  const loaded: PoolState = {
    poolAddress: market.activePoolAddress,
    configAddress: null as unknown as string,
    baseMint: market.mint,
    quoteMint,
    sqrtPrice: null as unknown as string,
    price,
    quoteReserve,
    baseReserve,
    migrationQuoteThreshold: null as unknown as string,
    curveProgressBps: null as unknown as number,
    migrated: (market.migrated ?? false) as boolean,
  };
  return {
    pool: loaded,
    decimals: base.decimals,
    supplyAtoms: base.supply,
    quoteDecimals,
    freshness: {
      status: "ok",
      fetchedAtUnix: Math.floor(Date.now() / 1000),
      source,
    },
  };
}

export async function loadPoolState(
  market: ResolvedLiveMarket,
): Promise<LoadedPool> {
  const cacheKey = `pool:${market.activePoolAddress}`;
  const fresh = readFreshCache<LoadedPool>(cacheKey, POOL_CACHE_MS);
  if (fresh) {
    return {
      ...fresh.value,
      freshness: {
        status: "ok",
        fetchedAtUnix: fresh.fetchedAtUnix,
        source: fresh.source,
      },
    };
  }

  try {
    const loaded =
      market.activeVenue === "damm-v2"
        ? await loadDammPool(market)
        : market.activeVenue === "dbc"
          ? await loadDbcPool(market)
          : await loadGenericPool(market);
    const stored = writeCache(cacheKey, loaded, loaded.freshness.source ?? "rpc");
    return {
      ...loaded,
      freshness: {
        status: "ok",
        fetchedAtUnix: stored.fetchedAtUnix,
        source: stored.source,
      },
    };
  } catch (error) {
    const stale = readCache<LoadedPool>(cacheKey, Number.POSITIVE_INFINITY);
    if (stale) {
      return {
        ...stale.value,
        freshness: {
          status: "stale",
          fetchedAtUnix: stale.fetchedAtUnix,
          source: stale.source,
          reason: error instanceof Error ? error.message : "Pool refresh failed.",
        },
      };
    }
    throw error;
  }
}

export { mintInfo };
