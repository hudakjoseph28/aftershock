import type { Candle } from "./contract";
import { uiNumberToDecimal } from "./amounts";

export interface CandleTrade {
  t: number;
  price: number;
  volumeQuote: number;
}

export function bucketTradesToCandles(
  trades: CandleTrade[],
  intervalSeconds: number,
  limit: number,
): Candle[] {
  const interval = Math.max(1, Math.floor(intervalSeconds));
  const buckets = new Map<
    number,
    { open: number; high: number; low: number; close: number; volume: number }
  >();
  const ordered = trades
    .filter(
      (trade) =>
        trade.t > 0 &&
        Number.isFinite(trade.price) &&
        trade.price > 0 &&
        Number.isFinite(trade.volumeQuote) &&
        trade.volumeQuote >= 0,
    )
    .slice()
    .sort((a, b) => a.t - b.t);

  for (const trade of ordered) {
    const t = Math.floor(trade.t / interval) * interval;
    const existing = buckets.get(t);
    if (!existing) {
      buckets.set(t, {
        open: trade.price,
        high: trade.price,
        low: trade.price,
        close: trade.price,
        volume: trade.volumeQuote,
      });
      continue;
    }
    existing.high = Math.max(existing.high, trade.price);
    existing.low = Math.min(existing.low, trade.price);
    existing.close = trade.price;
    existing.volume += trade.volumeQuote;
  }

  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(-Math.max(1, limit))
    .map(([t, bucket]) => ({
      t,
      open: uiNumberToDecimal(bucket.open),
      high: uiNumberToDecimal(bucket.high),
      low: uiNumberToDecimal(bucket.low),
      close: uiNumberToDecimal(bucket.close),
      volumeQuote: uiNumberToDecimal(bucket.volume),
    }));
}
