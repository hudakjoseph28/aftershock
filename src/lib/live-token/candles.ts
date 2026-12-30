import type { Candle } from "./contract";
import {
  CANDLE_CACHE_MS,
  DAMM_V2_API_BASE,
  DEFAULT_CANDLE_INTERVAL_SECONDS,
  DEFAULT_CANDLE_LIMIT,
  GECKO_OHLCV_BASE,
  MAX_CANDLE_LIMIT,
} from "./constants";
import { uiNumberToDecimal } from "./amounts";
import { readCache, readFreshCache, writeCache } from "./cache";
import { fetchJson } from "./rpc";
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
      const stored = writeCache(cacheKey, gecko.candles, "geckoterminal");
      return {
        candles: gecko.candles,
        freshness: {
          status: "ok",
          fetchedAtUnix: stored.fetchedAtUnix,
          source: stored.source,
        },
      };
    }

    if (market.activeVenue === "damm-v2") {
      const damm = await fetchDamm(pool, intervalSeconds, limit);
      if (damm.status === 200 && damm.candles.length > 0) {
        const stored = writeCache(cacheKey, damm.candles, "damm-v2-api");
        return {
          candles: damm.candles,
          freshness: {
            status: "ok",
            fetchedAtUnix: stored.fetchedAtUnix,
            source: stored.source,
          },
        };
      }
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
