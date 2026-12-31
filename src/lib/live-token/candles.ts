import type { Candle } from "./contract";
import {
  CANDLE_CACHE_MS,
  DAMM_V2_API_BASE,
  DEFAULT_CANDLE_INTERVAL_SECONDS,
  DEFAULT_CANDLE_LIMIT,
  GECKO_OHLCV_BASE,
  GECKO_POOL_BASE,
  MAX_CANDLE_LIMIT,
} from "./constants";
import { uiNumberToDecimal } from "./amounts";
import { readCache, readFreshCache, writeCache } from "./cache";
import { fetchJson } from "./rpc";
import { loadCurveSwapTrades } from "./curve-swaps";
import { bucketTradesToCandles, type CandleTrade } from "./trade-candles";
import type { CandleLoad, ResolvedLiveMarket } from "./types";

interface GeckoOhlcv {
  data?: {
    attributes?: {
      ohlcv_list?: number[][];
    };
  };
}

interface DammOhlcv {
  data?: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
}

function clampLimit(limit?: number): number {
  if (!limit || !Number.isFinite(limit)) {
    return DEFAULT_CANDLE_LIMIT;
  }
  return Math.max(1, Math.min(MAX_CANDLE_LIMIT, Math.floor(limit)));
}

function geckoPath(intervalSeconds: number): { timeframe: string; aggregate: number } {
  if (intervalSeconds >= 86_400) {
    return { timeframe: "day", aggregate: 1 };
  }
  if (intervalSeconds >= 3_600) {
    return { timeframe: "hour", aggregate: Math.max(1, Math.round(intervalSeconds / 3600)) };
  }
  const minutes = Math.max(1, Math.round(intervalSeconds / 60));
  if (minutes >= 15) {
    return { timeframe: "minute", aggregate: 15 };
  }
  if (minutes >= 5) {
    return { timeframe: "minute", aggregate: 5 };
  }
  return { timeframe: "minute", aggregate: 1 };
}

function dammTimeframe(intervalSeconds: number): string | null {
  if (intervalSeconds >= 86_400) return "24h";
  if (intervalSeconds >= 43_200) return "12h";
  if (intervalSeconds >= 14_400) return "4h";
  if (intervalSeconds >= 7_200) return "2h";
  if (intervalSeconds >= 3_600) return "1h";
  if (intervalSeconds >= 1_800) return "30m";
  if (intervalSeconds >= 300) return "5m";
  return null;
}

function parseGecko(body: unknown, limit: number): Candle[] {
  const list = (body as GeckoOhlcv)?.data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) {
    return [];
  }
  const candles: Candle[] = [];
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 6) {
      continue;
    }
    const [t, open, high, low, close, volume] = row;
    if (
      ![t, open, high, low, close, volume].every(
        (value) => typeof value === "number" && Number.isFinite(value),
      )
    ) {
      continue;
    }
    candles.push({
      t,
      open: uiNumberToDecimal(open),
      high: uiNumberToDecimal(high),
      low: uiNumberToDecimal(low),
      close: uiNumberToDecimal(close),
      volumeQuote: uiNumberToDecimal(volume),
    });
  }
  candles.sort((a, b) => a.t - b.t);
  return candles.slice(-limit);
}

function parseDamm(body: unknown, limit: number): Candle[] {
  const list = (body as DammOhlcv)?.data;
  if (!Array.isArray(list)) {
    return [];
  }
  const candles: Candle[] = [];
  for (const row of list) {
    if (
      !row ||
      ![row.timestamp, row.open, row.high, row.low, row.close, row.volume].every(
        (value) => typeof value === "number" && Number.isFinite(value),
      )
    ) {
      continue;
    }
    candles.push({
      t: row.timestamp,
      open: uiNumberToDecimal(row.open),
      high: uiNumberToDecimal(row.high),
      low: uiNumberToDecimal(row.low),
      close: uiNumberToDecimal(row.close),
      volumeQuote: uiNumberToDecimal(row.volume),
    });
  }
  candles.sort((a, b) => a.t - b.t);
  return candles.slice(-limit);
}

async function fetchGecko(
  pool: string,
  intervalSeconds: number,
  limit: number,
): Promise<{ candles: Candle[]; status: number }> {
  const { timeframe, aggregate } = geckoPath(intervalSeconds);
  const url =
    `${GECKO_OHLCV_BASE}/${pool}/ohlcv/${timeframe}` +
    `?aggregate=${aggregate}&limit=${limit}&currency=token&token=base`;
  const response = await fetchJson(url);
  if (response.status !== 200) {
    return { candles: [], status: response.status };
  }
  return { candles: parseGecko(response.body, limit), status: 200 };
}

interface GeckoTradeRow {
  attributes?: {
    block_timestamp?: string;
    kind?: string;
    from_token_amount?: string;
    to_token_amount?: string;
    price_from_in_currency_token?: string;
    price_to_in_currency_token?: string;
  };
}

function isBondingCurveMarket(market: ResolvedLiveMarket): boolean {
  if (
    market.activeVenue === "pumpfun-curve" ||
    market.activeVenue === "dbc" ||
    market.migrated === false
  ) {
    return true;
  }
  const dex = `${market.dex} ${market.discoveredPrimary?.dex ?? ""}`.toLowerCase();
  return /pumpfun|pump-fun|launchlab|letsbonk|bonk-fun|meteora-dbc|bags/.test(dex);
}

function okLoad(cacheKey: string, candles: Candle[], source: string): CandleLoad {
  const stored = writeCache(cacheKey, candles, source);
  return {
    candles,
    freshness: {
      status: "ok",
      fetchedAtUnix: stored.fetchedAtUnix,
      source: stored.source,
    },
  };
}

async function fetchGeckoTrades(pool: string): Promise<CandleTrade[]> {
  const response = await fetchJson(`${GECKO_POOL_BASE}/${pool}/trades`);
  if (response.status !== 200) {
    return [];
  }
  const rows = (response.body as { data?: GeckoTradeRow[] } | null)?.data;
  if (!Array.isArray(rows)) {
    return [];
  }
  const trades: CandleTrade[] = [];
  for (const row of rows) {
    const attr = row.attributes;
    if (!attr) continue;
    const kind = (attr.kind ?? "").toLowerCase();
    if (kind !== "buy" && kind !== "sell") continue;
    const t = Math.floor(Date.parse(attr.block_timestamp ?? "") / 1000);
    const tokenAmount = Number(
      kind === "buy" ? attr.to_token_amount : attr.from_token_amount,
    );
    const quoteAmount = Number(
      kind === "buy" ? attr.from_token_amount : attr.to_token_amount,
    );
    const priced = Number(
      kind === "buy"
        ? attr.price_to_in_currency_token
        : attr.price_from_in_currency_token,
    );
    const price =
      Number.isFinite(priced) && priced > 0
        ? priced
        : tokenAmount > 0
          ? quoteAmount / tokenAmount
          : 0;
    if (!(t > 0) || !(price > 0) || !(quoteAmount > 0)) continue;
    trades.push({ t, price, volumeQuote: quoteAmount });
  }
  return trades;
}

async function fetchDamm(
  pool: string,
  intervalSeconds: number,
  limit: number,
): Promise<{ candles: Candle[]; status: number }> {
  const timeframe = dammTimeframe(intervalSeconds);
  if (!timeframe) {
    return { candles: [], status: 0 };
  }
  const url = `${DAMM_V2_API_BASE}/pools/${pool}/ohlcv?timeframe=${timeframe}`;
  const response = await fetchJson(url);
  if (response.status !== 200) {
    return { candles: [], status: response.status };
  }
  return { candles: parseDamm(response.body, limit), status: 200 };
}

function staleCandles(cacheKey: string, reason: string): CandleLoad | null {
  const stale = readCache<Candle[]>(cacheKey, Number.POSITIVE_INFINITY);
  if (!stale) {
    return null;
  }
  return {
    candles: stale.value,
    freshness: {
      status: "stale",
      fetchedAtUnix: stale.fetchedAtUnix,
      source: stale.source,
      reason,
    },
  };
}

export async function loadCandles(
  market: ResolvedLiveMarket,
  intervalSeconds = DEFAULT_CANDLE_INTERVAL_SECONDS,
  limitArg?: number,
): Promise<CandleLoad> {
  const limit = clampLimit(limitArg);
  const pool = market.activePoolAddress;
  const cacheKey = `candles:${pool}:${intervalSeconds}:${limit}`;
  const fresh = readFreshCache<Candle[]>(cacheKey, CANDLE_CACHE_MS);
  if (fresh) {
    return {
      candles: fresh.value,
      freshness: {
        status: "ok",
        fetchedAtUnix: fresh.fetchedAtUnix,
        source: fresh.source,
      },
    };
  }

  try {
    const gecko = await fetchGecko(pool, intervalSeconds, limit);
    if (gecko.status === 200 && gecko.candles.length > 0) {
      return okLoad(cacheKey, gecko.candles, "geckoterminal");
    }

    if (market.activeVenue === "damm-v2") {
      const damm = await fetchDamm(pool, intervalSeconds, limit);
      if (damm.status === 200 && damm.candles.length > 0) {
        return okLoad(cacheKey, damm.candles, "damm-v2-api");
      }
    }

    if (isBondingCurveMarket(market)) {
      try {
        const swaps = await loadCurveSwapTrades({
          mint: market.mint,
          pool,
          quoteMint: market.quoteMint,
          baseVault: market.baseVault,
          quoteVault: market.quoteVault,
        });
        const candles = bucketTradesToCandles(swaps, intervalSeconds, limit);
        if (candles.length > 0) {
          return okLoad(cacheKey, candles, "on-chain-swaps");
        }
      } catch {
        // Fall through to the keyless trade tape when RPC history is thin or busy.
      }
    }

    const tape = await fetchGeckoTrades(pool);
    const tradeCandles = bucketTradesToCandles(tape, intervalSeconds, limit);
    if (tradeCandles.length > 0) {
      return okLoad(cacheKey, tradeCandles, "geckoterminal-trades");
    }

    const reason =
      gecko.status === 429
        ? "Candle source rate-limited. Keyless GeckoTerminal is about 5 calls per minute."
        : gecko.status === 200
          ? "Candle source returned no trades for this pool and interval."
          : `Candle source HTTP ${gecko.status || "unavailable"}.`;
    return (
      staleCandles(cacheKey, reason) ?? {
        candles: [],
        freshness: {
          status: "unknown",
          fetchedAtUnix: null,
          reason,
        },
      }
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Candle read failed.";
    return (
      staleCandles(cacheKey, reason) ?? {
        candles: [],
        freshness: {
          status: "unknown",
          fetchedAtUnix: null,
          reason,
        },
      }
    );
  }
}
