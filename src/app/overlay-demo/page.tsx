"use client";
import Link from "next/link";
import { useMemo, useEffect, useRef, useState } from "react";
import { Activity, ArrowLeft, ChartCandlestick } from "lucide-react";
import styles from "./demo.module.css";

const tokens = [
  { symbol: "GME", mint: "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS" },
  { symbol: "Max", mint: "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh" },
];
type Bar = {
  t: number;
  open: string;
  close: string;
  high: string;
  low: string;
  volumeQuote: string;
};
type Snapshot = {
  s: {
    mint: string;
    symbol?: string;
    candles: Bar[];
    supply: string;
    marketCapQuote: string;
    marketCapUsd: string;
    primaryPool: { dex: string };
  };
  fixture: boolean;
  quote: string;
};
type Point = { time: number; price: number };
type Shape = {
  points: Point[];
  style: {
    text?: string;
    lock: boolean;
    disableSave: boolean;
    overrides: { linewidth: number };
  };
};
type Host = Window & { tradingViewApi?: unknown };

export default function Demo() {
  const mount = useRef<HTMLDivElement>(null);
  const [token, setToken] = useState(""),
    [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const [cap, setCap] = useState(true),
    [usd, setUsd] = useState(true),
    [frame, setFrame] = useState(5);
  const [shapes, setShapes] = useState<Shape[]>([]);
  useEffect(() => {
    const root = mount.current!;
    const change = () => {
      const mint = new URL(location.href).searchParams.get("token");
      if (!mint) history.replaceState(null, "", "?token=" + tokens[0].mint);
      setToken(mint || tokens[0].mint);
      window.dispatchEvent(new Event("as:token"));
    };
    change();
    const read = (e: Event) => {
      setFailed(false);
      setSnapshot(JSON.parse((e as CustomEvent).detail));
    };
    const fail = () => setFailed(true);
    window.addEventListener("as:snapshot", read);
    window.addEventListener("as:load-error", fail);
    window.addEventListener("popstate", change);
    let stopped = false;
    const load = (files: string[]) => {
      const name = files.shift();
      if (!name || stopped) return;
      const script = document.createElement("script");
      script.src = "/overlay-demo/assets/" + name + ".js";
      script.dataset.aftershock = "demo";
      if (name === "content") script.dataset.tokens = JSON.stringify(tokens);
      script.onload = () => load(files);
      script.onerror = fail;
      root.append(script);
    };
    load(["client", "fixtures", "bridge", "content"]);
    return () => {
      stopped = true;
      root.replaceChildren();
      window.removeEventListener("as:snapshot", read);
      window.removeEventListener("as:load-error", fail);
      window.removeEventListener("popstate", change);
    };
  }, []);
  const s = snapshot?.s.mint === token ? snapshot.s : undefined;
  const symbol = tokens.find((item) => item.mint === token)?.symbol || s?.symbol;
  const dollar =
    usd && Number(s?.marketCapUsd) > 0 && Number(s?.marketCapQuote) > 0;
  const factor =
    (cap ? Number(s?.supply) : 1) *
    (dollar ? Number(s?.marketCapUsd) / Number(s?.marketCapQuote) : 1);
  const currency = dollar || (!s && usd) ? "USD" : snapshot?.quote || "Quote";
  const bars = useMemo(() => {
    const bars: Bar[] = [];
    for (const c of s?.candles || []) {
      const t = Math.floor(c.t / (frame * 60)) * frame * 60,
        prev = bars.at(-1);
      if (prev?.t === t) {
        prev.high = String(Math.max(+prev.high, +c.high));
        prev.low = String(Math.min(+prev.low, +c.low));
        prev.close = c.close;
        prev.volumeQuote = String(+prev.volumeQuote + Number(c.volumeQuote));
      } else bars.push({ ...c, t });
    }
    return bars;
  }, [s, frame]);
  const last = bars.at(-1);
  useEffect(() => {
    setShapes([]);
    if (!s || !last) return;
    const map = new Map<number, Shape>();
    let id = 0,
      alive = true;
    function createMultipointShape(points: Point[], style: Shape["style"]) {
      if (!style.lock || !style.disableSave) throw Error("Unsafe drawing");
      map.set(++id, { points, style });
      if (alive) setShapes([...map.values()]);
      return id;
    }
    const chart = {
      symbol: () => [s.mint, currency, cap ? "MCAP" : "PRICE"].join("/"),
      resolution: () => String(frame),
      exportData: async () => ({
        data: [
          [
            last.t,
            +last.open * factor,
            +last.high * factor,
            +last.low * factor,
            +last.close * factor,
          ],
        ],
      }),
      createMultipointShape,
      createShape: (p: Point, style: Shape["style"]) =>
        createMultipointShape([p], style),
      createOrderLine: () => {
        throw Error("Standalone library");
      },
      removeEntity(i: number) {
        map.delete(i);
        if (alive) setShapes([...map.values()]);
      },
    };
    const host = window as Host;
    host.tradingViewApi = { activeChart: () => chart };
    return () => {
      alive = false;
      delete host.tradingViewApi;
    };
  }, [s, currency, cap, frame, factor, last]);
  const visible = bars.slice(-80);
  const levels = [
    ...visible.flatMap((c) => [+c.low * factor, +c.high * factor]),
    ...shapes.flatMap((shape) => shape.points.map((p) => p.price)),
  ];
  const high = Math.max(...levels),
    low = Math.min(...levels),
    range = high - low || 1;
  const step = 880 / (visible.length + 12);
  const y = (v: number) => 35 + (340 * (high - v)) / range;
  const x = (t: number) =>
    step * (visible.length + (t - (last?.t || 0)) / (frame * 60));
  const maxVolume = Math.max(...visible.map((c) => +c.volumeQuote), 1);
  const format = (n: number) =>
    n.toLocaleString("en-US", {
      maximumSignificantDigits: 4,
      notation: "compact",
    });
  const time = (t: number) =>
    new Date(t * 1000).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    });
  return (
    <main id="main" className={styles.demo}>
      <header>
        <Link href="/">
          <ArrowLeft size={15} /> Aftershock
        </Link>
        <span>Chart preview</span>
        <nav>
          {tokens.map(({ mint: m, symbol }) => (
            <button
              key={m}
              aria-pressed={m === token}
              onClick={() => {
                if (m === token) return;
                history.pushState(null, "", "?token=" + m);
                setToken(m);
                window.dispatchEvent(new Event("as:token"));
              }}
            >
              {symbol}
            </button>
          ))}
        </nav>
      </header>
      <div ref={mount} />
      <article>
        <div className={styles.info}>
          <Activity color="#bea3ff" />
          <strong>{symbol || "Solana token"}</strong>
          <span>{s ? s.primaryPool.dex + " · Solana" : "Solana"}</span>
          {s && snapshot?.fixture && <em>Sample data</em>}
        </div>
        <section>
          <nav>
            <ChartCandlestick size={18} />
            {[5, 15].map((n) => (
              <button
                key={n}
                aria-pressed={frame === n}
                onClick={() => setFrame(n)}
              >
                {n}m
              </button>
            ))}
            <button onClick={() => setCap(!cap)}>
              {cap ? "Market cap" : "Price"} ⇅
            </button>
            <button onClick={() => setUsd(!usd)}>{currency} ⇅</button>
          </nav>
          <div data-aftershock-chart="" className={styles.plot}>
            {last ? (
              <svg
                viewBox="0 0 980 490"
                preserveAspectRatio="none"
                role="img"
                aria-label="Simulated TradingView chart"
              >
                {Array.from({ length: 6 }, (_, i) => {
                  const v = high - (range * i) / 5;
                  return (
                    <g key={i}>
                      <path d={`M0 ${y(v)}h890`} stroke="#232733" />
                      <text x="900" y={y(v) + 4}>
                        {format(v)}
                      </text>
                    </g>
                  );
                })}
                {visible.map((c, i) => {
                  const px = x(c.t),
                    a = y(+c.open * factor),
                    b = y(+c.close * factor),
                    color = a > b ? "#44d2ad" : "#f66b80",
                    vol = (+c.volumeQuote / maxVolume) * 58;
                  return (
                    <g key={c.t} fill={color}>
                      {i % 14 === 0 && (
                        <>
                          <path d={`M${px} 0v458`} stroke="#20232e" />
                          <text x={px} y="480">
                            {time(c.t)}
                          </text>
                        </>
                      )}
                      <line
                        x1={px}
                        x2={px}
                        y1={y(+c.high * factor)}
                        y2={y(+c.low * factor)}
                        stroke={color}
                      />
                      <rect
                        x={px - step * 0.35}
                        width={step * 0.7}
                        y={Math.min(a, b)}
                        height={Math.max(1, Math.abs(a - b))}
                      />
                      <rect
                        x={px - step * 0.35}
                        width={step * 0.7}
                        y={455 - vol}
                        height={vol}
                        opacity=".35"
                      />
                    </g>
                  );
                })}
                {shapes.map(({ points: [a, b], style }, i) =>
                  b ? (
                    <line
                      key={i}
                      stroke="#ff87a3"
                      opacity=".78"
                      strokeWidth={style.overrides.linewidth}
                      x1={x(a.time)}
                      x2={x(b.time)}
                      y1={y(a.price)}
                      y2={y(b.price)}
                    />
                  ) : (
                    <g key={i}>
                      <path
                        stroke="#ff87a3"
                        strokeDasharray="5 4"
                        d={`M0 ${y(a.price)}h890`}
                      />
                      <text
                        x="12"
                        y={y(a.price) - 8}
                        style={{ fill: "#ff9bb1" }}
                      >
                        {style.text} · {format(a.price)}
                      </text>
                    </g>
                  ),
                )}
              </svg>
            ) : (
              <p role="status">
                {failed || s ? (
                  <>
                    Market data unavailable.{" "}
                    <button onClick={() => location.reload()}>Retry</button>
                  </>
                ) : (
                  `Loading ${symbol || "token"} market data…`
                )}
              </p>
            )}
          </div>
        </section>
        <footer>
          Drag a holder from Aftershock onto the chart to
          preview a sell.
        </footer>
        <h3>Market history</h3>
        <table>
          <thead>
            <tr>
              {["Time", "Open", "High", "Low", "Close", "Volume"].map((v) => (
                <th key={v}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible
              .slice(-6)
              .reverse()
              .map((c) => (
                <tr key={c.t}>
                  <td>{time(c.t)}</td>
                  {[c.open, c.high, c.low, c.close].map((v, i) => (
                    <td key={i}>{format(+v * factor)}</td>
                  ))}
                  <td>
                    {format(+c.volumeQuote)} {snapshot?.quote}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </article>
    </main>
  );
}
