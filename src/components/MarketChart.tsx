"use client";
import { useEffect, useRef } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  createSeriesMarkers,
  LineStyle,
  type UTCTimestamp,
} from "lightweight-charts";
import { compact, type Bar } from "@/lib/chartData";
import type { Move } from "@/lib/analysis";
import type { Trade } from "@/lib/watchAdapter";

const green = "#20b99b",
  red = "#f35669",
  violet = "#bc9aff";
const utc = (n: number) => n as UTCTimestamp;
export function MarketChart({
  bars,
  multiplier = 1,
  move,
  threshold,
  stop,
  trades,
  interval = 300,
  launch = false,
}: {
  bars: Bar[];
  multiplier?: number;
  move?: Move;
  threshold?: number;
  stop?: number;
  trades?: Trade[];
  interval?: number;
  launch?: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current || !bars.length) return;
    const grid = { color: "#ffffff09" };
    const chart = createChart(el.current, {
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: "#9591a3",
        fontSize: 11,
      },
      grid: { vertLines: grid, horzLines: grid },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderVisible: false,
        ...(launch ? { tickMarkFormatter: (t: number) => "#" + t / 60 } : {}),
      },
      localization: {
        priceFormatter: compact,
        ...(launch ? { timeFormatter: (t: number) => "Fill " + t / 60 } : {}),
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.12, bottom: 0.21 },
      },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: green,
      downColor: red,
      wickUpColor: green,
      wickDownColor: red,
      borderVisible: false,
      priceLineVisible: !move,
      priceFormat: { type: "custom", formatter: compact, minMove: 0.00000001 },
      autoscaleInfoProvider: (
        base: () => import("lightweight-charts").AutoscaleInfo | null,
      ) => {
        const info = base();
        if (info?.priceRange)
          for (const price of [stop, threshold])
            if (price) {
              info.priceRange.minValue = Math.min(
                info.priceRange.minValue,
                price,
              );
              info.priceRange.maxValue = Math.max(
                info.priceRange.maxValue,
                price,
              );
            }
        return info;
      },
    });
    const volume = chart.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      lastValueVisible: false,
      priceLineVisible: false,
      priceFormat: { type: "volume" },
    });
    volume
      .priceScale()
      .applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });
    const rows = bars.map((b) => ({
      time: utc(b.t),
      open: b.open * multiplier,
      close: b.close * multiplier,
      high: b.high * multiplier,
      low: b.low * multiplier,
    }));
    volume.setData(
      bars.map((b) => ({
        time: utc(b.t),
        value: b.volume,
        color: (b.close >= b.open ? green : red) + "55",
      })),
    );
    const last = bars[bars.length - 1];
    const markers = (trades ?? [])
      .flatMap((t) => {
        const bar = bars.find(
          (b) => t.timestampUnix >= b.t && t.timestampUnix < b.t + interval,
        );
        const buy = t.side === "buy";
        return bar
          ? [
              {
                time: utc(bar.t),
                position: buy ? ("belowBar" as const) : ("aboveBar" as const),
                shape: "circle" as const,
                color: buy ? green : red,
                text: buy ? "B" : "S",
              },
            ]
          : [];
      })
      .sort((a, b) => a.time - b.time);
    if (move) {
      const time = utc(last.t + interval * 4);
      const point = {
        time,
        open: move.before,
        close: move.after,
        high: Math.max(move.before, move.after),
        low: Math.min(move.before, move.after),
        color: violet,
        wickColor: violet,
      };
      rows.push(point);
      markers.push({
        time,
        position: "aboveBar",
        shape: "circle",
        color: violet,
        text: "What if",
      });
    }
    candles.setData(rows);
    createSeriesMarkers(candles, markers);
    for (const [price, title, color] of [
      [stop, "Stop reference", "#ffc070"],
      [threshold, "Alert preview", violet],
    ] as const)
      if (price)
        candles.createPriceLine({
          price,
          title,
          color,
          lineStyle: LineStyle.Dashed,
          lineWidth: 1,
        });
    const count = rows.length;
    chart.timeScale().setVisibleLogicalRange({
      from: launch
        ? -1
        : Math.max(-2, count - Math.floor(el.current.clientWidth / 7)),
      to: Math.max(count + (launch ? 2 : 12), launch ? 16 : 25),
    });
    return () => chart.remove();
  }, [bars, multiplier, move, threshold, stop, trades, interval, launch]);
  return bars.length ? (
    <div className="plot" ref={el} />
  ) : (
    <div className="plot center">Candle history unavailable.</div>
  );
}
