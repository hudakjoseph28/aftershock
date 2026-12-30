import { launchBars, intervalFor } from "@/lib/rehearsal";
import { LadderLines, type Ladder, type Axis } from "./Ladder";
import { PriceHandle, type PriceMapping } from "./controls/PriceHandle";
import { colors, type Path } from "@/lib/planner";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  ColorType,
  CrosshairMode,
  type UTCTimestamp,
  type IPrimitivePaneView,
} from "lightweight-charts";
import { useEffect, useState, useMemo, useRef } from "react";
import type {
  LiveTokenSnapshot,
  PoolState,
  SimulationResult,
} from "@/lib/engine/contract";
import { time, num } from "@/lib/model";
import { compact, history, money, simulated, type Bar } from "@/lib/chartData";
import { Amount, engine, ErrorText } from "./common";
import { Pause, Play } from "lucide-react";

const up = "#0F977D",
  down = "#F3344B";
const utc = (t: number) => t as UTCTimestamp;
export const range = {
  none: [0, 0],
  quiet: [-0.02, 0.02],
  continuation: [-0.2, -0.05],
  mixed: [-0.12, 0.12],
};
const color = (bar: Bar) => (bar.close >= bar.open ? up : down);

type ChartProps = {
  ladder?: Ladder;
  limits?: {
    stop: number;
    take: number;
    change: (v: { stop: number } | { take: number }) => void;
  };
  paths?: Path[];
  live?: LiveTokenSnapshot;
  result?: SimulationResult;
  flow?: "none" | "quiet" | "mixed" | "continuation";
  ticker: string;
  unit: string;
  supply: number;
  quoteUsd?: number;
  imageUrl?: string;
  devId?: string;
  intervalSeconds?: number;
  onInterval?: (seconds: number) => void;
};
export function Chart({
  limits,
  ladder,
  live,
  result,
  paths,
  ticker,
  unit,
  supply,
  quoteUsd,
  devId,
  intervalSeconds,
  onInterval,
}: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const mapping = useRef<PriceMapping | null>(null);
  const showLimits = !!limits;
  const limitRange = useRef({ stop: -20, take: 50 });
  const rescale = useRef<() => void>(() => {});
  useEffect(() => {
    if (limits) {
      limitRange.current = { stop: limits.stop, take: limits.take };
      rescale.current();
    }
  }, [limits]);
  const [cap, setCap] = useState(true);
  const [usd, setUsd] = useState(Boolean(quoteUsd && quoteUsd > 0));
  const [hover, setHover] = useState<Bar>();
  const axisRef = useRef<Axis | null>(null);
  const launch = ladder?.result;
  const revealedRun = useRef<typeof launch>(undefined);
  const cursor = ladder?.cursor ?? 0;
  const levels = JSON.stringify(
    ladder?.rungs.flatMap((r) =>
      "marketCapQuote" in r.trigger ? [+r.trigger.marketCapQuote] : [],
    ) ?? [],
  );
  const drawReplay = useRef<(n: number) => void>(() => {});
  const pool = launch?.poolAfter ?? result?.poolAfter ?? live!.pool;
  const fx = usd && quoteUsd && quoteUsd > 0 ? quoteUsd : 1;
  const pricedInUsd = Boolean(usd && quoteUsd && quoteUsd > 0);
  const multiplier = (cap ? supply : 1) * fx;

  const candles = live?.candles;
  const feed = useMemo(
    () => history(candles ?? [], intervalSeconds),
    [candles, intervalSeconds],
  );
  const native = live?.candleIntervalSeconds ?? (live ? 300 : 0);
  const bars = useMemo(() => {
    if (launch) return launchBars(launch, launch.fills.length);
    const rows = [...feed];
    const last = rows.at(-1);
    if (result) {
      rows.push(
        ...simulated(result, last?.t ?? result.chart[0].t, live?.pool.migrated),
      );
    }
    return rows;
  }, [feed, result, live?.pool.migrated, launch]);
  const current = hover ?? (launch ? launchBars(launch, cursor) : bars).at(-1);
  const delta = current ? current.close - current.open : 0;
  const displayUnit = pricedInUsd ? "USD" : unit;
  useEffect(() => {
    if (quoteUsd && quoteUsd > 0) setUsd(true);
  }, [quoteUsd]);
  useEffect(() => {
    setHover(undefined);
    const element = ref.current!;
    let displayed = bars;
    const axis = (n: number) => money(Math.max(0, n), pricedInUsd);
    const chart = createChart(element, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0b0c10" },
        textColor: "#a7abb6",
        fontFamily: "Menlo, Consolas, monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "#ffffff09" },
        horzLines: { color: "#ffffff09" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#b5b8c299", style: LineStyle.Dashed },
        horzLine: { color: "#b5b8c299", style: LineStyle.Dashed },
      },
      timeScale: {
        timeVisible: true,
        barSpacing: 15,
        rightOffset: Math.max(2, Math.round(element.clientWidth / 90)),
        tickMarkFormatter: (t: unknown) =>
          new Date((Number(t) - (launch?.chart[0].t ?? 0)) * 1000)
            .toISOString()
            .slice(11, (native && native < 60) || result || launch ? 19 : 16),
        secondsVisible: Boolean((native && native < 60) || result || launch),
        borderColor: "#1f212c",
      },
      rightPriceScale: {
        borderVisible: false,
        entireTextOnly: showLimits,
        scaleMargins: launch
          ? { top: 0.15, bottom: 0.22 }
          : { top: showLimits ? 0.2 : 0.17, bottom: 0.32 },
      },
      localization: {
        priceFormatter: axis,
        tickmarksPriceFormatter: (ticks: number[]) => {
          const pill = (displayed.at(-1)?.close ?? +pool.price) * multiplier;
          const clearance =
            ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) * 0.53 : 0;
          return ticks.map((n) =>
            n < 0 || Math.abs(n - pill) <= clearance ? "" : axis(n),
          );
        },
      },
    });
    const format = {
      type: "custom" as const,
      minMove:
        10 ** (Math.floor(Math.log10(+pool.price * multiplier || 1)) - 5),
      formatter: axis,
    };
    const entry =
      Number((launch ?? result)?.chart[0].price ?? pool.price) * multiplier;
    const bounds: number[] = JSON.parse(levels);
    const capScale = multiplier / supply;
    const floor = Math.min(
      entry,
      ...bounds.map((n) => n * capScale),
      ...bars.map((b) => b.low * multiplier),
    );
    const ceiling = Math.max(
      entry,
      ...bounds.map((n) => n * capScale),
      ...bars.map((b) => b.high * multiplier),
    );
    const padding = Math.max(entry * 0.1, (ceiling - floor) * 0.04);
    const priceAt = (percent: number) => entry * (1 + percent / 100);
    const extent = {
      min: Math.min(-40, limitRange.current.stop),
      max: Math.max(60, limitRange.current.take),
    };
    const series = chart.addSeries(CandlestickSeries, {
      ...(showLimits || launch
        ? {
            autoscaleInfoProvider: (
              original: () => import("lightweight-charts").AutoscaleInfo | null,
            ) => {
              if (launch)
                return {
                  priceRange: {
                    minValue: floor - padding,
                    maxValue: ceiling + padding,
                  },
                };
              const info = original();
              if (info?.priceRange) {
                info.priceRange.minValue = Math.min(
                  info.priceRange.minValue,
                  priceAt(extent.min),
                );
                info.priceRange.maxValue = Math.max(
                  info.priceRange.maxValue,
                  priceAt(extent.max),
                );
              }
              return info;
            },
          }
        : {}),
      upColor: up,
      downColor: down,
      borderVisible: false,
      wickUpColor: up,
      wickDownColor: down,
      priceLineStyle: LineStyle.Dotted,
      priceLineWidth: 1,
      priceFormat: format,
    });
    const volume = chart.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volume
      .priceScale()
      .applyOptions({ scaleMargins: { top: 0.81, bottom: 0 } });
    const start = launch?.chart[0].t ?? 0;
    const horizon = launch ? launch.candles.at(-1)!.t - start : 0;
    const interval = launch ? intervalFor(launch) : 1;
    const slots = Math.floor(horizon / interval) + 1;

    let byTime = new Map<number, Bar>();
    let trades: Bar[] = [];
    function renderBars(rows: Bar[]) {
      displayed = rows;
      trades = rows.filter((b) => b.fill);
      byTime = new Map(rows.map((b) => [b.t, b]));
      const values = rows.map((b) => ({
        time: utc(b.t),
        open: b.open * multiplier,
        high: b.high * multiplier,
        low: b.low * multiplier,
        close: b.close * multiplier,
      }));
      const lookup = new Map(values.map((v) => [v.time, v]));
      // Empty time buckets reserve space only. They never create OHLC values.
      series.setData(
        launch
          ? Array.from({ length: slots }, (_, i) => {
              const time = utc(start + i * interval);
              return lookup.get(time) ?? { time };
            })
          : values,
      );
      volume.setData(
        rows.map((b) => ({
          time: utc(b.t),
          value: b.volume,
          color: color(b) + "88",
        })),
      );
    }
    renderBars(bars);
    if (launch) {
      const scale = chart.timeScale();
      axisRef.current = {
        xAt: (n) =>
          Number(
            scale.logicalToCoordinate(
              Math.min(
                slots - 1,
                n / interval,
              ) as import("lightweight-charts").Logical,
            ),
          ),
        timeAt: (x) => {
          const n = Math.max(
            0,
            Math.min(
              horizon,
              Math.round(Number(scale.coordinateToLogical(x)) * interval),
            ),
          );
          const bond = launch.timeToBondSeconds;
          return bond !== null && Math.abs(n - bond) < interval ? bond : n;
        },
        fromY: (y) => Number(series.coordinateToPrice(y)) / capScale,
      };
      drawReplay.current = (n) => {
        renderBars(launchBars(launch, n));
        setHover(undefined);
      };
      if (!bars.length) {
        const refLine = chart.addSeries(LineSeries, {
          priceFormat: format,
          lineVisible: false,
          color: "#aa9aba",
        });
        refLine.setData([{ time: utc(launch.chart[0].t), value: entry }]);
      }
    }
    if (!bars.length && result) {
      const level = chart.addSeries(LineSeries, {
        priceFormat: format,
        lineVisible: false,
        crosshairMarkerVisible: false,
        color: "#7f879a",
        priceLineStyle: LineStyle.Dotted,
      });
      level.setData([
        {
          time: utc(result.chart[0].t),
          value: +result.chart[0].price * multiplier,
        },
      ]);
    }

    chart.subscribeCrosshairMove((e) =>
      setHover(e.time ? byTime.get(+e.time) : undefined),
    );

    const anchor = feed?.at(-1)?.t ?? result?.chart[0].t ?? 0;
    const pathsData =
      paths?.slice(1).map(({ result: r }) => {
        let prev = anchor;
        return simulated(r, anchor, live?.pool.migrated).map((b) => {
          prev = Math.max(
            prev + 1,
            (result?.chart[0].t ?? anchor) + (b.elapsed ?? 0),
          );
          return { ...b, t: prev };
        });
      }) ?? [];
    const end = Math.max(
      trades.at(-1)?.t ?? 0,
      ...pathsData.map((data) => data.at(-1)?.t ?? 0),
    );
    pathsData.forEach((data, i) => {
      const points = data.map((b) => ({
        time: utc(b.t),
        value: b.close * multiplier,
      }));
      const first = points[0],
        last = points.at(-1);
      if (!first || !last) return;
      const prior = bars.filter((b) => b.t < first.time).at(-1);
      if (prior)
        points.unshift({ time: utc(prior.t), value: prior.close * multiplier });
      if (last.time < end) points.push({ time: utc(end), value: last.value });
      chart
        .addSeries(LineSeries, {
          lineType: LineType.WithSteps,
          color: colors[i + 1],
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          priceFormat: format,
          pointMarkersVisible: true,
          pointMarkersRadius: 3,
        })
        .setData(points);
    });
    const scale = chart.timeScale();
    const handles =
      element.parentElement!.querySelectorAll<HTMLElement>("[data-limit]");
    function align() {
      element
        .parentElement!.querySelectorAll<HTMLElement>("[data-seconds]")
        .forEach((h) => {
          if (axisRef.current)
            h.style.left =
              axisRef.current.xAt(Number(h.dataset.seconds)) + "px";
        });
      element
        .parentElement!.querySelectorAll<HTMLElement>("[data-cap]")
        .forEach((h) => {
          const y = series.priceToCoordinate(Number(h.dataset.cap) * capScale);
          h.style.visibility =
            y === null || y < 0 || y > element.clientHeight - 22
              ? "hidden"
              : "visible";
          if (y !== null) h.style.top = y + "px";
        });
      handles.forEach((h) => {
        const y = series.priceToCoordinate(priceAt(Number(h.dataset.limit)));
        if (y !== null) h.style.top = y + "px";
      });
    }
    if (showLimits) {
      mapping.current = {
        toY: (p) => Number(series.priceToCoordinate(priceAt(p))),
        fromY: (y) => 100 * (Number(series.coordinateToPrice(y)) / entry - 1),
      };
      rescale.current = () => {
        const { stop, take } = limitRange.current;
        if (stop < extent.min || take > extent.max) {
          extent.min = Math.min(stop, extent.min);
          extent.max = Math.max(take, extent.max);
          series.applyOptions({ priceFormat: format });
        }
        align();
      };
    }
    let revealed = false;
    const view: IPrimitivePaneView = {
      renderer: () => ({
        draw(target) {
          target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
            const xAt = (t: number) => scale.timeToCoordinate(utc(t));
            const yAt = (p: number) => series.priceToCoordinate(p);
            c.save();
            if (showLimits || launch) align();
            const bond = launch?.timeToBondSeconds;
            const migration =
              launch && bond != null
                ? displayed.find((b) => (b.elapsed ?? -1) >= bond)
                : trades.find((b) => b.migration);
            if (migration) {
              const x = xAt(migration.t);
              if (x !== null) {
                c.save();
                c.setLineDash([2, 4]);
                c.strokeStyle = "#ffad58";
                c.beginPath();
                c.moveTo(x, 0);
                c.lineTo(x, mediaSize.height);
                c.stroke();
                c.fillStyle = "#ffad58";
                c.fillText("Bond", x + 4, 12);
                c.restore();
              }
            }
            const first = trades[0];
            if (first && feed?.length) {
              const x = xAt(first.t),
                prev = xAt(bars[bars.length - trades.length - 1].t);
              if (x !== null && prev !== null) {
                const boundary = (x + prev) / 2;
                if (
                  !revealed &&
                  !showLimits &&
                  !matchMedia("(prefers-reduced-motion: reduce)").matches
                ) {
                  revealed = true;
                  element.animate(
                    [
                      {
                        clipPath:
                          "inset(0 " +
                          Math.max(0, element.clientWidth - boundary) +
                          "px 0 0)",
                      },
                      { clipPath: "inset(0 0 0 0)" },
                    ],
                    { duration: 430, easing: "ease-out" },
                  );
                }
                c.shadowBlur = 8;
                c.shadowColor = "#b37cff";
                c.setLineDash([4, 4]);
                c.strokeStyle = "#859bff99";
                c.beginPath();
                c.moveTo(boundary, 0);
                c.lineTo(boundary, mediaSize.height);
                c.stroke();
                c.setLineDash([]);
                c.shadowBlur = 0;
                c.fillStyle = "#bd9aff";
                c.font = "11px Geist";
                c.fillText(
                  "Simulated",
                  Math.min(boundary + 4, mediaSize.width - 58),
                  12,
                );
              }
            }
            function bubble(x: number, y: number, text: string, bg: string) {
              c.beginPath();
              c.arc(x, y, text.length === 2 ? 10 : 8, 0, Math.PI * 2);
              c.fillStyle = bg;
              c.fill();
              c.lineWidth = 2;
              c.strokeStyle = "#0f1014";
              c.stroke();
              c.textAlign = "center";
              c.textBaseline = "middle";
              c.font = "600 10px Geist";
              c.fillStyle = "white";
              c.fillText(text, x, y + 0.5);
            }
            for (const [i, b] of trades.entries()) {
              const buy = b.fill!.side === "buy",
                x = xAt(b.t),
                y = yAt((buy ? b.low : b.high) * multiplier);
              if (x === null || y === null) continue;
              const dev =
                b.fill!.actorGroupId === devId ||
                result?.holderGroupsAfter.some(
                  (g) => g.id === b.fill!.actorGroupId && g.kind === "dev-bag",
                );
              if (
                launch &&
                !dev &&
                i % Math.max(1, Math.ceil(trades.length / 9)) !== 0 &&
                i !== trades.length - 1
              )
                continue;
              bubble(
                x,
                y + (buy ? 14 : -14),
                dev ? "D" : buy ? "B" : "S",
                dev ? "#9a64fb" : buy ? up : down,
              );
              const high = yAt(b.high * multiplier);
              if (b.migration && high !== null)
                bubble(x, high - 14, "M", "#637bff");
            }
            c.restore();
          });
        },
      }),
    };
    series.attachPrimitive({ paneViews: () => [view] });
    if (launch) {
      scale.setVisibleLogicalRange({ from: -2, to: slots + 3 });
      if (
        !matchMedia("(prefers-reduced-motion: reduce)").matches &&
        revealedRun.current !== launch
      )
        element.animate(
          [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }],
          { duration: 410, easing: "ease-out" },
        );
      revealedRun.current = launch;
    } else if (result && trades.length) {
      const width = scale.width() || element.clientWidth - 80;
      const spaces = new Set([...trades, ...pathsData.flat()].map((b) => b.t))
        .size;
      const visible =
        spaces +
        (feed?.length
          ? Math.min(feed.length, Math.max(10, Math.floor(width / 21)))
          : 0);
      scale.setVisibleLogicalRange({
        from: bars.length - trades.length + spaces - visible - 1.5,
        to: bars.length - trades.length + spaces + 1,
      });
    } else {
      chart.timeScale().fitContent();
    }
    return () => {
      drawReplay.current = () => {};
      axisRef.current = null;
      mapping.current = null;
      rescale.current = () => {};
      chart.remove();
    };
  }, [
    showLimits,
    launch,
    levels,
    supply,
    bars,
    multiplier,
    paths,
    result,
    live?.pool.migrated,
    devId,
    native,
    pool.price,
    feed,
    pricedInUsd,
  ]);
  useEffect(() => {
    drawReplay.current(cursor);
  }, [launch, cursor, multiplier, levels, supply]);
  return (
    <div className="terminal">
      <div className="chart-tools">
        <div className="frames">
          <strong>
            {ticker} / {displayUnit}
          </strong>
          {live &&
            onInterval &&
            [300, 900, 3600].map((seconds) => (
              <button
                key={seconds}
                disabled={!feed.length || seconds < native}
                aria-pressed={seconds === intervalSeconds}
                onClick={() => onInterval(seconds)}
              >
                {seconds === 3600 ? "1h" : seconds / 60 + "m"}
              </button>
            ))}
        </div>
        <div>
          <button aria-pressed={cap} onClick={() => setCap(true)}>
            MarketCap
          </button>
          /
          <button aria-pressed={!cap} onClick={() => setCap(false)}>
            Price
          </button>
          {quoteUsd && quoteUsd > 0 ? (
            <>
              <button aria-pressed={usd} onClick={() => setUsd(true)}>
                USD
              </button>
              /
              <button aria-pressed={!usd} onClick={() => setUsd(false)}>
                {unit}
              </button>
            </>
          ) : null}
        </div>
      </div>
      <div className="ohlc">
        {current ? (
          <>
            <span>
              {current.fill
                ? "Sim +" + num(current.elapsed ?? 0, 1) + "s"
                : "History"}
            </span>
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k}>
                {k[0].toUpperCase()}{" "}
                <b
                  style={{ color: color(current) }}
                  title={String(current[k] * multiplier)}
                >
                  {money(current[k] * multiplier, pricedInUsd)}
                </b>
              </span>
            ))}
            <span style={{ color: color(current) }}>
              {delta > 0 ? "+" : ""}
              {money(delta * multiplier, pricedInUsd)} (
              {((100 * delta) / current.open).toFixed(2)}%)
            </span>
            <span>
              Vol{" "}
              <b title={String(current.volume)}>
                {compact(current.volume)} {unit}
              </b>
            </span>
          </>
        ) : (
          <span>No candles available</span>
        )}
      </div>
      <div className="graph">
        <div ref={ref} />
        {ladder && (
          <LadderLines
            ladder={ladder}
            axis={axisRef}
            unit={displayUnit}
            fx={fx}
          />
        )}
        {ladder?.place && (
          <button
            className="place"
            aria-label="Place market cap rung"
            onClick={(e) => {
              const n = axisRef.current?.fromY(
                e.clientY - e.currentTarget.getBoundingClientRect().top,
              );
              if (n && n > 0) ladder.place?.(n);
            }}
          />
        )}
        {limits && (
          <>
            <PriceHandle
              label="Stop loss"
              value={limits.stop}
              min={-100}
              max={0}
              mapping={mapping}
              onChange={(stop) => limits.change({ stop })}
            />
            <PriceHandle
              label="Take profit"
              value={limits.take}
              min={0}
              max={Math.max(500, limits.take)}
              mapping={mapping}
              onChange={(take) => limits.change({ take })}
            />
          </>
        )}
      </div>
      {result?.fills.some((f) => f.side === "off-chart") && (
        <div className="chart-note">
          Off-chart transfers have no pool volume or price candle.
        </div>
      )}
    </div>
  );
}
export function Migration({ pool }: { pool: PoolState }) {
  const bps = pool.curveProgressBps;
  return (
    <>
      <div className="row">
        <b className={pool.migrated ? "tag" : ""}>
          {pool.migrated ? "Curve complete → DAMM v2" : "DBC migration"}
        </b>
        <span className="mono" title={bps + " bps"}>
          {bps > 0 ? (bps / 100).toFixed(1) : "0"}%
        </span>
      </div>
      <progress aria-label="Migration progress" value={bps} max={10000} />
    </>
  );
}
export function Live({
  snap,
  unit,
  quoteUsd,
  onSnapshot,
}: {
  snap: LiveTokenSnapshot;
  unit: string;
  quoteUsd?: number;
  onSnapshot?: (snapshot: LiveTokenSnapshot) => void;
}) {
  const [updated, refresh] = useState(Date.now());
  const [interval, setIntervalSeconds] = useState(
    snap.candleIntervalSeconds ?? 300,
  );
  const [live, set] = useState(snap),
    [paused, pause] = useState(false),
    [error, fail] = useState(""),
    [now, tick] = useState(Date.now());
  const cursor = useRef<string | undefined>(undefined);
  useEffect(() => {
    set(snap);
    setIntervalSeconds(snap.candleIntervalSeconds ?? 300);
  }, [snap]);
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (paused) return;
    let active = true,
      busy = false;
    const t = setInterval(async () => {
      if (busy) return;
      busy = true;
      const r = await engine.pollLiveToken({
        address: snap.address,
        cursor: cursor.current,
        candleIntervalSeconds: interval,
        candleLimit: 1000,
      });
      busy = false;
      if (!active) return;
      if (!r.ok) return fail("Stale · " + r.error.message);
      if (r.value.snapshot.pool.poolAddress !== snap.pool.poolAddress)
        return fail("Stale · Pool changed. Reload the token.");
      cursor.current = r.value.cursor;
      if (r.value.changed) {
        set(r.value.snapshot);
        onSnapshot?.(r.value.snapshot);
        refresh(Date.now());
      }
      fail("");
    }, 5000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [paused, snap, interval, onSnapshot]);
  async function changeInterval(seconds: number) {
    setIntervalSeconds(seconds);
    const result = await engine.pollLiveToken({
      address: snap.address,
      candleIntervalSeconds: seconds,
      candleLimit: 1000,
    });
    if (result.ok) {
      set(result.value.snapshot);
      onSnapshot?.(result.value.snapshot);
      refresh(Date.now());
    }
  }
  const pool = live.pool;
  const address = pool.dammV2PoolAddress ?? pool.poolAddress;
  const age = Math.floor(now / 1000 - live.fetchedAtUnix);
  const usd = quoteUsd ?? (live.quoteUsd ? Number(live.quoteUsd) : undefined);
  return (
    <section className="card stack">
      <div className="row">
        <h2>Live chart</h2>
        <button className="secondary" onClick={() => pause(!paused)}>
          {paused ? <Play size={15} /> : <Pause size={15} />}
          {paused ? "Resume" : "Pause"}
        </button>
      </div>
      <small>
        {live.source === "mock" ? "Mock feed" : "Mainnet"} ·{" "}
        {time(live.fetchedAtUnix)}
      </small>
      <Chart
        live={live}
        ticker={live.symbol || "Token"}
        supply={+live.supply}
        unit={unit}
        quoteUsd={usd}
        imageUrl={live.imageUrl}
        intervalSeconds={interval}
        onInterval={(seconds) => void changeInterval(seconds)}
      />
      {!live.candles.length && <small>Candles unavailable.</small>}
      <small>
        Snapshot age ·{" "}
        {live.source === "mock"
          ? Math.max(0, Math.floor((now - updated) / 1000))
          : Math.max(0, age)}
        s {live.source === "mock" ? "since sample update" : ""}
        {paused ? " · Paused" : ""}
      </small>
      <ErrorText message={error} />
      <div className="metrics">
        <div>
          {pool.migrated ? "Quote in pool" : "Quote in curve"}
          <b>
            <Amount value={pool.quoteReserve} /> {unit}
          </b>
        </div>
        <div>
          Market cap
          <b>
            {usd ? (
              money(+pool.price * +live.supply * usd, true)
            ) : (
              <>
                <Amount value={+pool.price * +live.supply} /> {unit}
              </>
            )}
          </b>
        </div>
      </div>
      <p>
        Market cap reflects the full supply at spot. Only the pool reserve is
        available for swaps.
      </p>
      <Migration pool={pool} />
      <dl className="live-meta">
        <div className="row">
          <dt>Pool</dt>
          <dd title={address}>
            {address.slice(0, 6)}…{address.slice(-6)}
          </dd>
        </div>
        <div className="row">
          <dt>Migration threshold</dt>
          <dd>
            <Amount value={pool.migrationQuoteThreshold} /> {unit}
          </dd>
        </div>
        <div className="row">
          <dt>Fee schedule</dt>
          <dd>{pool.migrated ? "DAMM v2" : "DBC curve"}</dd>
        </div>
      </dl>
    </section>
  );
}
export function Holders({
  snap,
  hypoTop,
  onHypoTop,
}: {
  snap: LiveTokenSnapshot;
  hypoTop?: number;
  onHypoTop?: (value: number) => void;
}) {
  const unknown = !snap.holderGroups.some((g) => !g.isPoolInventory);
  return (
    <section className="card stack">
      <h2>Snapshot holders</h2>
      {snap.totalHolders ? (
        <small>{snap.totalHolders} holders on the last lookup</small>
      ) : null}
      {unknown ? (
        <label>
          Hypothetical holder size · % of supply
          <input
            type="number"
            min={0}
            max={100}
            value={hypoTop ?? 10}
            onChange={(e) => onHypoTop?.(Number(e.target.value))}
          />
          <small>
            Hypothetical sizes are not chain balances. Use them only when the
            live holder lookup is unavailable.
          </small>
        </label>
      ) : null}
      <div className="metrics">
        {[
          "dev-bag",
          "top-holders",
          "bundle",
          "sniper",
          "retail",
          "curve-vault",
        ].map((kind, i) => {
          const g = snap.holderGroups.find(
            (g) => g.kind === kind && (i === 5 || !g.isPoolInventory),
          );
          return (
            <div key={kind} className={i === 5 ? "vault" : ""}>
              {
                [
                  "Dev bag",
                  "Top holders",
                  "Suspected bundle",
                  "Sniper",
                  "Retail",
                  "Vault · excluded",
                ][i]
              }
              <b>{g ? num(g.supplyShareBps / 100) + "%" : "Unknown"}</b>
            </div>
          );
        })}
      </div>
      <small>
        Pool inventory is excluded from sells. Bundle evidence unavailable.
        Common control is unverified.
      </small>
    </section>
  );
}
