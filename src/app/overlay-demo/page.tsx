"use client";
import Link from "next/link";
import { useState, useEffect } from "react";
import { sample, migratedSample } from "@/lib/model";
import type { Candle } from "@/lib/engine/contract";
import { history, type Bar } from "@/lib/chartData";
import { MarketChart } from "@/components/MarketChart";
import { short } from "@/lib/analysis";

export default function Demo() {
  const [token, set] = useState(migratedSample),
    [bars, update] = useState<Bar[]>([]);
  useEffect(() => {
    const mint = new URLSearchParams(location.search).get("token");
    if (mint === sample) set(sample);
    else window.history.replaceState(null, "", "?token=" + migratedSample);
    const script = document.createElement("script");
    script.src = "/overlay-demo/assets/content.js";
    script.dataset.aftershock = "demo";
    document.getElementById("overlay-root")!.append(script);
    return () => script.remove();
  }, []);
  useEffect(() => {
    update([]);
    function onCandles(event: MessageEvent) {
      if (
        event.origin !== location.origin ||
        event.data?.type !== "aftershock-candles" ||
        event.data.mint !== token ||
        !Array.isArray(event.data.candles)
      )
        return;
      update(history(event.data.candles as Candle[]));
    }
    window.addEventListener("message", onCandles);
    return () => window.removeEventListener("message", onCandles);
  }, [token]);
  return (
    <main id="main" className="terminal">
      <div id="overlay-root" />
      <div className="row">
        <Link href="/">← Home</Link>
        <small>Overlay demo — simulates Axiom / Dexscreener page</small>
        <div className="chips">
          {[migratedSample, sample].map((mint, i) => (
            <button
              key={mint}
              aria-pressed={mint === token}
              onClick={() => {
                window.history.replaceState(null, "", "?token=" + mint);
                set(mint);
              }}
            >
              {i ? "GME" : "SAN"}
            </button>
          ))}
        </div>
      </div>
      <h2>
        {token === sample ? "GME" : "SAN"}{" "}
        <small>{short(token)} &nbsp; / &nbsp; SOL · 5m</small>
      </h2>
      {bars.length ? <MarketChart bars={bars} /> : <Backdrop />}
      <h3>Market history</h3>
      <table className="history">
        <thead>
          <tr>
            <th>Time</th>
            <th>Close (SOL)</th>
            <th>Volume (SOL)</th>
          </tr>
        </thead>
        <tbody>
          {bars
            .slice(-8)
            .reverse()
            .map((b) => (
              <tr key={b.t}>
                <td>{new Date(b.t * 1000).toLocaleString()}</td>
                <td>
                  {b.close.toLocaleString("en-US", {
                    maximumSignificantDigits: 6,
                  })}
                </td>
                <td>
                  {b.volume.toLocaleString("en-US", {
                    maximumSignificantDigits: 5,
                  })}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </main>
  );
}
// Decorative terminal illustration only. Never supplied to the analysis panel.
function Backdrop() {
  const value = (i: number) =>
    330 -
    i * 1.5 +
    Math.sin(i * 0.105) * 57 +
    Math.sin(i * 0.36) * 19 +
    Math.sin(i * 2.23) * 9;
  return (
    <div className="mock">
      <small>Illustrative backdrop · awaiting market data</small>
      <svg viewBox="0 0 1240 470">
        {Array.from({ length: 174 }, (_, i) => {
          const a = value(i),
            b = value(i + 1),
            c = a > b ? "#20b99b" : "#ef4960";
          return (
            <g key={i} transform={"translate(" + i * 7 + " 0)"} fill={c}>
              <path
                stroke={c}
                d={"M0 " + (Math.min(a, b) - 7) + "V" + (Math.max(a, b) + 9)}
              />
              <rect
                x="-2"
                y={Math.min(a, b)}
                width="5"
                height={Math.abs(b - a)}
              />
              <rect
                opacity=".4"
                width="5"
                y={456 - Math.abs(a - b) * 2}
                height={Math.abs(a - b) * 2}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
