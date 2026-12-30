import type { Candle } from "@/lib/drydock/contract";
import type { TaggedFill } from "./types";

export function buildCandles(
  fills: TaggedFill[],
  startUnix: number,
  horizonSeconds: number,
  intervalSeconds: number,
  openPrice: string,
): Candle[] {
  const interval = Math.max(1, Math.floor(intervalSeconds));
  const endUnix = startUnix + Math.max(horizonSeconds, interval);
  const buckets = new Map<
    number,
    { open: number; high: number; low: number; close: number; volume: number }
  >();

  let lastClose = Number(openPrice);
  for (let t = startUnix; t <= endUnix; t += interval) {
    buckets.set(t, {
      open: lastClose,
      high: lastClose,
      low: lastClose,
      close: lastClose,
      volume: 0,
    });
  }

  const ordered = [...fills].sort((a, b) => a.tUnix - b.tUnix);
  for (const fill of ordered) {
    const bucketT = startUnix + Math.floor((fill.tUnix - startUnix) / interval) * interval;
    const bucket = buckets.get(bucketT) ?? {
      open: lastClose,
      high: lastClose,
      low: lastClose,
      close: lastClose,
      volume: 0,
    };
    const price = Number(fill.priceAfter);
    if (bucket.volume === 0 && bucket.open === lastClose) {
      bucket.open = Number(fill.priceBefore);
      bucket.high = Math.max(bucket.open, price);
      bucket.low = Math.min(bucket.open, price);
    } else {
      bucket.high = Math.max(bucket.high, price);
      bucket.low = Math.min(bucket.low, price);
    }
    bucket.close = price;
    bucket.volume += fillVolumeQuote(fill);
    buckets.set(bucketT, bucket);
    lastClose = price;
  }

  let carry = Number(openPrice);
  const candles: Candle[] = [];
  for (const t of [...buckets.keys()].sort((a, b) => a - b)) {
    const bucket = buckets.get(t)!;
    if (bucket.volume === 0) {
      bucket.open = carry;
      bucket.high = carry;
      bucket.low = carry;
      bucket.close = carry;
    } else {
      carry = bucket.close;
    }
    candles.push({
      t,
      open: formatPrice(bucket.open),
      high: formatPrice(bucket.high),
      low: formatPrice(bucket.low),
      close: formatPrice(bucket.close),
      volumeQuote: formatPrice(bucket.volume),
    });
  }
  return candles;
}

export function defaultCandleInterval(horizonSeconds: number): number {
  if (horizonSeconds <= 120) return 5;
  if (horizonSeconds <= 900) return 15;
  return 30;
}

function fillVolumeQuote(fill: TaggedFill): number {
  if (fill.side === "buy") return Number(fill.amountIn);
  if (fill.side === "sell") return Number(fill.amountOut);
  return 0;
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(18).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return text === "-0" ? "0" : text || "0";
}
