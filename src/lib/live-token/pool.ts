import { PublicKey } from "@solana/web3.js";
import {
  getPriceFromSqrtPrice,
  TokenDecimal,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getPriceFromSqrtPrice as getDammPriceFromSqrtPrice } from "@meteora-ag/cp-amm-sdk";
import { getMint } from "@solana/spl-token";
import type { PoolState } from "./contract";
import { atomsToUi, curveProgressBps, decimalToUi } from "./amounts";
import { POOL_CACHE_MS, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "./constants";
import { readCache, readFreshCache, writeCache } from "./cache";
import { getDammClient, getDbcClient } from "./clients";
import { ensureMainnet } from "./rpc";
import type { ResolvedLiveMarket, SectionFreshness } from "./types";

export interface LoadedPool {
  pool: PoolState;
  decimals: number;
  supplyAtoms: bigint;
  quoteDecimals: number;
  freshness: SectionFreshness;
}

async function mintInfo(mint: string): Promise<{
  decimals: number;
  supply: bigint;
  programId: PublicKey;
}> {
  const connection = await ensureMainnet();
  const key = new PublicKey(mint);
  const account = await connection.getAccountInfo(key);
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
  const mintAccount = await getMint(connection, key, "confirmed", programId);
  return {
    decimals: mintAccount.decimals,
    supply: mintAccount.supply,
    programId,
  };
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
    poolAddress: market.dbcPoolAddress,
    configAddress: market.dbcConfigAddress,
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
    poolAddress: market.dammV2PoolAddress,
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
        : await loadDbcPool(market);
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
