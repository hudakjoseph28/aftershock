import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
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
import { candleFrames, time, num } from "@/lib/model";
import {
  compact,
  history,
  money,
  simulated,
  type Bar,
} from "@/lib/chartData";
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
  live,
  result,
  flow = "none",
  ticker,
  unit,
  supply,
  quoteUsd,
  imageUrl,
  devId,
  intervalSeconds,
  onInterval,
}: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [cap, setCap] = useState(true);
  const [usd, setUsd] = useState(Boolean(quoteUsd && quoteUsd > 0));
  const [hover, setHover] = useState<Bar>();
  const pool = result?.poolAfter ?? live!.pool;
  const fx = usd && quoteUsd && quoteUsd > 0 ? quoteUsd : 1;
  const pricedInUsd = fx !== 1;
  const multiplier = (cap ? supply : 1) * fx;
  const snapshot = Number(result?.chart[0].price ?? pool.price);
  const feed = live?.candles;
  const native = live?.candleIntervalSeconds ?? intervalSeconds ?? 0;
  const bars = useMemo(() => {
    const rows = feed?.length ? history(feed) : [];
    const last = rows.at(-1);
    if (result) {
      rows.push(
        ...simulated(
          result,
          last?.t ?? result.chart[0].t,
          live?.pool.migrated,
        ),
      );
    }
    return rows;
  }, [feed, result, live?.pool.migrated]);
  const headerPrice = +pool.price;
  const current = hover ?? bars.at(-1);
  const delta = current ? current.close - current.open : 0;
  const displayUnit = pricedInUsd ? "USD" : unit;
  useEffect(() => {
    if (quoteUsd && quoteUsd > 0) setUsd(true);
  }, [quoteUsd]);
  useEffect(() => {
    setHover(undefined);
    const element = ref.current!;
    const axis = (n: number) => money(Math.max(0, n), pricedInUsd);
    const chart = createChart(element, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0F1014" },
        textColor: "#a7abb6",
        fontFamily: "Menlo, Consolas, monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "#1F212C" },
        horzLines: { color: "#1F212C" },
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
          new Date(Number(t) * 1000)
            .toISOString()
            .slice(11, (native && native < 60) || result ? 19 : 16),
        secondsVisible: Boolean((native && native < 60) || result),
        borderColor: "#1f212c",
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.17, bottom: 0.32 },
      },
      localization: {
        priceFormatter: axis,
        tickmarksPriceFormatter: (ticks: number[]) => {
          const pill = (bars.at(-1)?.close ?? +pool.price) * multiplier;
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
    const series = chart.addSeries(CandlestickSeries, {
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
    series.setData(
      bars.map((b) => ({
        time: utc(b.t),
        open: b.open * multiplier,
        high: b.high * multiplier,
        low: b.low * multiplier,
        close: b.close * multiplier,
      })),
    );
    volume.setData(
      bars.map((b) => ({
        time: utc(b.t),
        value: b.volume,
        color: color(b) + "88",
      })),
    );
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
    const byTime = new Map(bars.map((b) => [b.t, b]));
    chart.subscribeCrosshairMove((e) =>
      setHover(e.time ? byTime.get(+e.time) : undefined),
    );
    const trades = bars.filter((b) => b.fill);
    const last = bars.at(-1);
    const endPrice = +pool.price * multiplier;
    const anchor = Math.max(last?.t ?? 0, result?.chart.at(-1)?.t ?? 0);
    const [lo, hi] = range[flow];
    const estimate = !!result && flow !== "none";
    if (estimate) {
      for (const edge of [lo, hi]) {
        chart
          .addSeries(LineSeries, {
            color: "#ad98ff",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            lastValueVisible: false,
            priceLineVisible: false,
            crosshairMarkerVisible: false,
            priceFormat: format,
          })
          .setData(
            Array.from({ length: 7 }, (_, i) => ({
              time: utc(anchor + i * 10),
              value: endPrice * (1 + (edge * i) / 6),
            })),
          );
      }
    }
    const scale = chart.timeScale();
    const view: IPrimitivePaneView = {
      renderer: () => ({
        draw(target) {
          target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
            const xAt = (t: number) => scale.timeToCoordinate(utc(t));
            const yAt = (p: number) => series.priceToCoordinate(p);
            c.save();
            if (estimate) {
              const x = xAt(anchor),
                end = xAt(anchor + 60),
                y = yAt(endPrice),
                top = yAt(endPrice * (1 + hi)),
                bottom = yAt(endPrice * (1 + lo));
              if (
                x !== null &&
                end !== null &&
                y !== null &&
                top !== null &&
                bottom !== null
              ) {
                c.beginPath();
                c.moveTo(x, y);
                c.lineTo(end, top);
                c.lineTo(end, bottom);
                c.closePath();
                c.fillStyle = "#9e83ff38";
                c.fill();
              }
            }
            const first = trades[0];
            if (first && feed?.length) {
              const x = xAt(first.t),
                prev = xAt(bars[bars.length - trades.length - 1].t);
              if (x !== null && prev !== null) {
                const boundary = (x + prev) / 2;
                c.setLineDash([4, 4]);
                c.strokeStyle = "#859bff99";
                c.beginPath();
                c.moveTo(boundary, 0);
                c.lineTo(boundary, mediaSize.height);
                c.stroke();
                c.setLineDash([]);
                c.fillStyle = "#92a6ff";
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
            for (const b of trades) {
              const buy = b.fill!.side === "buy",
                x = xAt(b.t),
                y = yAt((buy ? b.low : b.high) * multiplier);
              if (x === null || y === null) continue;
              const dev =
                b.fill!.actorGroupId === devId ||
                result?.holderGroupsAfter.some(
                  (g) => g.id === b.fill!.actorGroupId && g.kind === "dev-bag",
                );
              bubble(
                x,
                y + (buy ? 14 : -14),
                dev ? (buy ? "DB" : "DS") : buy ? "B" : "S",
                buy ? up : down,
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
    if (result && trades.length) {
      const width = scale.width() || element.clientWidth - 80;
      const spaces =
        Math.max(trades.length, Math.min(12, bars.length)) +
        (estimate ? 7 : 0) +
        3;
      const barSpacing = Math.max(9, Math.min(15, width / spaces));
      scale.applyOptions({
        barSpacing,
        rightOffset: Math.min(
          Math.max(2, Math.round((width / barSpacing) * 0.16)),
          Math.max(2, width / barSpacing - spaces + 1),
        ),
      });
    } else {
      chart.timeScale().fitContent();
    }
    return () => chart.remove();
  }, [
    bars,
    multiplier,
    flow,
    result,
    devId,
    native,
    pool.price,
    feed,
    pricedInUsd,
  ]);
  return (
    <div className="terminal">
      <div className="token-stats">
        <div className="symbol">
          {imageUrl ? (
            // Token image is optional and comes from metadata or the holder report.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt="" width={27} height={27} />
          ) : (
            <i>{ticker.slice(0, 1)}</i>
          )}
          {ticker} / {displayUnit}
        </div>
        <div>
          Market cap
          <b title={String(headerPrice * supply * fx)}>
            {money(headerPrice * supply * fx, pricedInUsd)}
            {pricedInUsd ? "" : " " + unit}
          </b>
        </div>
        <div>
          Price
          <b title={String(headerPrice * fx)}>
            {money(headerPrice * fx, pricedInUsd)}
          </b>
        </div>
        <div title="Quote reserve">
          Liquidity
          <b title={pool.quoteReserve}>
            {compact(+pool.quoteReserve)} {unit}
          </b>
        </div>
        <div>
          Supply<b title={String(supply)}>{compact(supply)}</b>
        </div>
        <div>
          Curve
          <b>
            {pool.migrated
              ? "DAMM v2"
              : num(pool.curveProgressBps / 100, 1) + "%"}
          </b>
        </div>
      </div>
      <div className="chart-tools">
        <div>
          {feed?.length
            ? candleFrames.map((frame) => (
                <button
                  key={frame.id}
                  aria-pressed={native === frame.seconds}
                  onClick={() => onInterval?.(frame.seconds)}
                >
                  {frame.id}
                </button>
              ))
            : null}
          {result && <span>{feed?.length ? "+ " : ""}Per fill</span>}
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
              {current.fill ? "Sim +" + current.elapsed + "s" : "History"}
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
          <span>Snapshot · Add an event to see its impact</span>
        )}
      </div>
      <div className="graph">
        <div ref={ref} />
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
            {usd
              ? money(+pool.price * +live.supply * usd, true)
              : (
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
