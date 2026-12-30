import type { Candle, SimulationResult, Fill } from "./engine/contract";

export function compact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n < 0) return "-" + compact(-n);
  if (!n) return "0";
  for (const [size, suffix] of [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ] as const) {
    if (n >= size) return Number((n / size).toFixed(2)) + suffix;
  }
  if (n >= 1) return String(Number(n.toPrecision(5)));
  if (n >= 0.0001) return n.toFixed(6).replace(/\.?0+$/, "");
  const digits = Math.min(12, Math.max(6, Math.ceil(-Math.log10(n)) + 3));
  return n.toFixed(digits).replace(/\.?0+$/, "") || "0";
}

export function money(n: number, usd: boolean): string {
  return usd ? (n < 0 ? "-$" : "$") + compact(Math.abs(n)) : compact(n);
}

export type Bar = {
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  fill?: Fill;
  migration?: boolean;
  elapsed?: number;
};

export function executions(result: SimulationResult, alreadyMigrated = false) {
  const { chart, fills, poolAfter } = result;
  let cursor = 1,
    migrated = alreadyMigrated;
  const seed =
    result.mode === "design" ? Number(chart[0]?.quoteReserve ?? 0) : 0;
  return fills.map((fill, i) => {
    while (cursor < chart.length - (fills.length - i)) {
      const current = chart[cursor],
        prev = chart[cursor - 1];
      if (
        +current.price === +fill.priceAfter &&
        !(current.t > prev.t && current.price === prev.price)
      )
        break;
      cursor++;
    }
    const point = chart[cursor++];
    const crossed =
      !!point &&
      +point.quoteReserve - seed >= +poolAfter.migrationQuoteThreshold - 1e-12;
    const migration =
      !migrated && poolAfter.migrated && fill.side === "buy" && crossed;
    migrated ||= migration;
    const quote = fill.side === "buy" ? fill.amountIn : fill.amountOut;
    return {
      point,
      fill,
      quote,
      migration,
      migrated,
      elapsed: point ? point.t - chart[0].t : undefined,
    };
  });
}

export function history(candles: Candle[], seconds = 0): Bar[] {
  const bars = candles.map((c) => ({
    t: c.t,
    open: +c.open,
    close: +c.close,
    low: +c.low,
    high: +c.high,
    volume: +c.volumeQuote,
  }));
  if (!seconds) return bars;
  const rows: Bar[] = [];
  for (const bar of bars) {
    const t = Math.floor(bar.t / seconds) * seconds;
    const last = rows.at(-1);
    if (last?.t !== t) {
      rows.push({ ...bar, t });
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
    last.volume += bar.volume;
  }
  return rows;
}

export function simulated(
  result: SimulationResult,
  lastTime: number,
  alreadyMigrated = false,
): Bar[] {
  const spot = +result.chart[0].price;
  let close = spot;
  let previous = lastTime;
  return executions(result, alreadyMigrated).flatMap(
    ({ point, fill, migration, elapsed }) => {
      if (fill.side === "off-chart") return [];
      const open = close;
      close = +fill.priceAfter;
      const stamp = point?.t ?? result.chart[0].t;
      previous = Math.max(previous + 1, stamp);
      return [
        {
          t: previous,
          open,
          close,
          high: Math.max(open, close),
          low: Math.min(open, close),
          volume: Math.abs(+fill.priceImpact.quoteDelta),
          fill,
          migration,
          elapsed,
        },
      ];
    },
  );
}
