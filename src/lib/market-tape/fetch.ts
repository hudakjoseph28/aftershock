import { readCache, readFreshCache, writeCache } from "@/lib/live-token/cache";
import { fetchJson } from "@/lib/live-token/rpc";
import type { ResolvedLiveMarket, SectionFreshness } from "@/lib/live-token/types";
import {
  GECKO_POOL_TRADES_BASE,
  GECKO_TOKEN_POOLS_BASE,
  MAX_TAPE_POOLS,
  TRADE_CACHE_MS,
} from "./constants";
import { dedupeTape, parseGeckoTrades } from "./parse";
import type { TapeLoad, TapeTrade } from "./types";

interface GeckoPoolRow {
  attributes?: {
    address?: string;
    reserve_in_usd?: string;
  };
}

async function geckoJson(url: string): Promise<unknown> {
  const request = {
    timeoutMs: 10_000,
    headers: { accept: "application/json" },
  };
  let response = await fetchJson(url, request);
  if (response.status === 429) {
    const waitMs = Math.min(Math.max(response.retryAfterMs ?? 800, 400), 2_000);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    response = await fetchJson(url, request);
  }
  if (response.status === 429) {
    throw new Error("GeckoTerminal trade tape HTTP 429.");
  }
  if (response.status !== 200) {
    throw new Error(`GeckoTerminal trade tape HTTP ${response.status}.`);
  }
  return response.body;
}

async function listTokenPools(mint: string): Promise<string[]> {
  const cacheKey = `tape-pools:${mint}`;
  const fresh = readFreshCache<string[]>(cacheKey, 60_000);
  if (fresh) {
    return fresh.value;
  }
  try {
    const body = await geckoJson(`${GECKO_TOKEN_POOLS_BASE}/${mint}/pools`);
    const rows = (body as { data?: GeckoPoolRow[] } | null)?.data ?? [];
    const ranked = rows
      .map((row) => ({
        address: row.attributes?.address ?? "",
        reserve: Number(row.attributes?.reserve_in_usd ?? 0),
      }))
      .filter((row) => row.address)
      .sort((a, b) => b.reserve - a.reserve)
      .map((row) => row.address);
    writeCache(cacheKey, ranked, "geckoterminal-pools");
    return ranked;
  } catch {
    return [];
  }
}

async function fetchPoolTrades(
  mint: string,
  poolAddress: string,
): Promise<TapeTrade[]> {
  const cacheKey = `tape-trades:${poolAddress}:${mint}`;
  const fresh = readFreshCache<TapeTrade[]>(cacheKey, TRADE_CACHE_MS);
  if (fresh) {
    return fresh.value;
  }
  try {
    const body = await geckoJson(`${GECKO_POOL_TRADES_BASE}/${poolAddress}/trades`);
    const trades = parseGeckoTrades(body, mint, poolAddress);
    writeCache(cacheKey, trades, "geckoterminal-trades");
    return trades;
  } catch (error) {
    const stale = readCache<TapeTrade[]>(cacheKey, 24 * 60 * 60_000);
    if (stale?.value.length) {
      return stale.value;
    }
    throw error;
  }
}

function uniquePools(addresses: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const address of addresses) {
    if (!address || seen.has(address)) {
      continue;
    }
    seen.add(address);
    out.push(address);
  }
  return out;
}

export async function loadMarketTape(
  market: ResolvedLiveMarket,
): Promise<TapeLoad> {
  const listed = await listTokenPools(market.mint);
  const poolAddresses = uniquePools([
    market.activePoolAddress,
    market.dammV2PoolAddress,
    market.dbcPoolAddress,
    ...listed,
  ]).slice(0, MAX_TAPE_POOLS);

  const trades: TapeTrade[] = [];
  const errors: string[] = [];
  for (const poolAddress of poolAddresses) {
    try {
      trades.push(...(await fetchPoolTrades(market.mint, poolAddress)));
    } catch (error) {
      errors.push(
        error instanceof Error ? error.message : `Tape read failed for ${poolAddress}.`,
      );
    }
  }

  const merged = dedupeTape(trades);
  const freshness: SectionFreshness =
    merged.length > 0
      ? {
          status: errors.length > 0 ? "stale" : "ok",
          fetchedAtUnix: Math.floor(Date.now() / 1000),
          source: "geckoterminal-trades",
          reason: errors.length > 0 ? errors.join(" ") : undefined,
        }
      : {
          status: "unknown",
          fetchedAtUnix: null,
          source: "geckoterminal-trades",
          reason:
            errors[0] ??
            "No keyless pool trades were returned for this mint.",
        };

  return { trades: merged, poolAddresses, freshness };
}
