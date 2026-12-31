"use client";
import { useEffect, useState, useRef } from "react";
import client from "../../../extension/client.js";
import type { GetEngineInfoResponse, LiveHolder } from "@/lib/engine/contract";
import type {
  WhatIfMode,
  WhatIfValue,
  WhatIfCandle,
} from "@/lib/what-if/types";
import type { SafeSizeValue } from "@/lib/safe-size/types";
import type { SellAlertEvent } from "@/lib/wallet-watch/sells";
import { getDrydockEngine } from "@/lib/engine/adapter";
import { short, type Snapshot } from "@/lib/analysis";
import { post } from "@/lib/watchAdapter";
import styles from "./features.module.css";

export function usePanelCapabilities(enabled: boolean) {
  const [flags, set] = useState<GetEngineInfoResponse["capabilities"]>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    getDrydockEngine()
      .getEngineInfo()
      .then((result) => {
        if (
          active &&
          result.ok &&
          result.value.engine.contractVersion === "1.2.0"
        )
          set(result.value.capabilities);
      });
    return () => {
      active = false;
    };
  }, [enabled]);
  return flags;
}

export function panelExclusions(snapshot: Snapshot): Map<string, string> {
  return client.exclusions(snapshot);
}

export function HolderMetrics({ holder: h }: { holder: LiveHolder }) {
  const score = h.sellLikelihood;
  if (h.unrealizedPnlMultiple == null && score == null) return null;
  return (
    <small className={styles.metrics}>
      Est. PnL{" "}
      {h.unrealizedPnlMultiple == null
        ? "—"
        : h.unrealizedPnlMultiple.toFixed(2) + "×"}
      {score != null && (
        <b
          className={
            score >= 70 ? styles.high : score >= 40 ? styles.med : styles.low
          }
          title={["Sell likelihood", ...(h.sellLikelihoodReasons || [])].join(
            " · ",
          )}
        >
          Sell {score}/100
        </b>
      )}
    </small>
  );
}

export function SafeSize({ address, mint }: { address: string; mint: string }) {
  const [size, set] = useState<SafeSizeValue | null | "hidden">();
  useEffect(() => {
    const c = new AbortController();
    async function load() {
      try {
        const r = await fetch("/v1/safe-size", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address }),
          signal: AbortSignal.any([c.signal, AbortSignal.timeout(45000)]),
        });
        if (r.status === 404) {
          set("hidden");
          return;
        }
        const data = await r.json();
        if (!c.signal.aborted)
          set(
            r.ok &&
              data.ok &&
              data.value?.mint === mint &&
              data.value.maxBuySol != null
              ? data.value
              : null,
          );
      } catch {
        if (!c.signal.aborted) set(null);
      }
    }
    load();
    return () => c.abort();
  }, [address, mint]);
  if (size === "hidden") return null;
  return (
    <div className={styles.card}>
      <div className="between">
        Safe Size{" "}
        <strong>
          {size === undefined
            ? "Loading…"
            : size === null
              ? "Unavailable"
              : size.maxBuySol + " SOL"}
        </strong>
      </div>
      {size && (
        <small>
          {size.limitingScenario === "now"
            ? "Now"
            : size.limitingScenario === "after-top-5-twap"
              ? "After top 5 TWAP"
              : "—"}{" "}
          · {size.maxExitSlippageBps ?? "—"} bps max exit slippage
        </small>
      )}
    </div>
  );
}

function Path({ candles }: { candles: WhatIfCandle[] }) {
  if (!candles.length) return null;
  const high = Math.max(...candles.map((c) => +c.high)),
    low = Math.min(...candles.map((c) => +c.low));
  const y = (v: string) => 4 + (64 * (high - Number(v))) / (high - low || 1);
  const step = 280 / candles.length;
  return (
    <svg
      viewBox="0 0 280 72"
      width="100%"
      role="img"
      aria-label="Projected price by candle"
    >
      {candles.map((c, i) => (
        <g
          key={i}
          transform={`translate(${step * (i + 0.5)},0)`}
          color={+c.close >= +c.open ? "#63d5ad" : "#f58a9f"}
        >
          <title>
            {i + 1} · {c.open} → {c.close}
          </title>
          <path stroke="currentColor" d={`M0,${y(c.high)} V${y(c.low)}`} />
          <path
            stroke="currentColor"
            strokeWidth={Math.min(14, step * 0.62)}
            d={`M0,${y(c.open)} V${y(c.close) === y(c.open) ? y(c.open) + 1 : y(c.close)}`}
          />
        </g>
      ))}
    </svg>
  );
}

export function WhatIf({
  address,
  mint,
  pool,
  wallets,
  preferred,
  modes,
}: {
  address: string;
  mint: string;
  pool: string;
  wallets: string[];
  preferred: string;
  modes: WhatIfMode[];
}) {
  const [seller, pick] = useState(
    wallets.includes(preferred) ? preferred : wallets[0] || "top-5-holders",
  );
  const [mode, choose] = useState<WhatIfMode>("instant"),
    [chunks, count] = useState(6),
    [minutes, duration] = useState(5),
    [share, portion] = useState(2500);
  const [result, set] = useState<WhatIfValue>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function clear() {
    request.current?.abort();
    wait(false);
    fail("");
    set(undefined);
  }
  async function run() {
    clear();
    wait(true);
    const c = (request.current = new AbortController());
    try {
      const value = await post<WhatIfValue>(
        "what-if",
        {
          address,
          poolAddress: pool,
          ...(wallets.includes(seller)
            ? { wallets: [seller] }
            : { preset: seller }),
          ...client.modeFields(mode, chunks, minutes, share),
          candleCount: 8,
        },
        c.signal,
      );
      if (value.mint !== mint || value.poolAddress !== pool)
        throw Error("Quote does not match this market");
      if (!c.signal.aborted) set(value);
    } catch (e) {
      if (!c.signal.aborted)
        fail(e instanceof Error ? e.message : "Quote unavailable");
    } finally {
      if (!c.signal.aborted) wait(false);
    }
  }
  return (
    <>
      <label>
        Seller
        <select
          value={seller}
          onChange={(e) => {
            clear();
            pick(e.target.value);
          }}
        >
          <option value="top-5-holders">Top 5 holders</option>
          <option value="top-10-holders">Top 10 holders</option>
          {wallets.map((w) => (
            <option key={w} value={w}>
              {short(w)}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.segment}>
        {modes.map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => {
              clear();
              choose(m);
            }}
          >
            {{ instant: "Instant", twap: "TWAP", partial: "Partial" }[m]}
          </button>
        ))}
      </div>
      {mode === "twap" && (
        <div className={styles.options}>
          <label>
            Chunks
            <select
              value={chunks}
              onChange={(e) => {
                clear();
                count(+e.target.value);
              }}
            >
              {Array.from({ length: 23 }, (_, i) => (
                <option key={i}>{i + 2}</option>
              ))}
            </select>
          </label>
          <label>
            Minutes
            <select
              value={minutes}
              onChange={(e) => {
                clear();
                duration(+e.target.value);
              }}
            >
              {Array.from({ length: 60 }, (_, i) => (
                <option key={i}>{i + 1}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {mode === "partial" && (
        <div className={styles.segment}>
          {[2500, 5000, 7500].map((n) => (
            <button
              key={n}
              aria-pressed={share === n}
              onClick={() => {
                clear();
                portion(n);
              }}
            >
              {n / 100}%
            </button>
          ))}
        </div>
      )}
      <button className="primary wide" disabled={busy} onClick={run}>
        {busy ? "Calculating…" : "Run what-if"}
      </button>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div className={styles.card}>
          <div className="between">
            <strong className={styles.high}>
              {(result.percentMoveBps / 100).toFixed(2)}%
            </strong>
            {result.quoteOut} {result.quoteAsset} out
          </div>
          <small>
            {result.mode === "twap"
              ? `${result.chunkCount ?? chunks} chunks / ${result.durationMinutes ?? minutes}m`
              : result.mode === "partial"
                ? (result.partialShareBps ?? share) / 100 + "% of bag"
                : "Instant"}{" "}
            · Projected price
          </small>
          <Path candles={client.projection(result)} />
          {result.mode === "twap" && (
            <small>{client.chunkImpact(result)}</small>
          )}
          <div className="between">
            <small>
              Target {Number(result.after.priceQuote).toPrecision(5)}{" "}
              {result.quoteAsset}
            </small>
            <button onClick={clear}>Clear</button>
          </div>
        </div>
      )}
    </>
  );
}

export function SellAlerts({
  mint,
  watch,
  holders,
}: {
  mint: string;
  watch: string[];
  holders: LiveHolder[];
}) {
  const [alerts, set] = useState<SellAlertEvent[]>([]);
  const balances = useRef(holders);
  useEffect(() => {
    balances.current = holders;
  }, [holders]);
  useEffect(() => {
    const c = new AbortController();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    client.watchSells(
      "",
      mint,
      watch,
      ({ sell }: { sell?: SellAlertEvent }) => {
        if (!sell) return;
        const text = client.sellText(
          sell,
          balances.current.find((h) => h.owner === sell.wallet)?.amount,
        );
        const row = { ...sell, alert: text };
        set((rows) => [row, ...rows].slice(0, 3));
        const timer = setTimeout(() => {
          set((rows) => rows.filter((r) => r !== row));
          timers.delete(timer);
        }, 12000);
        timers.add(timer);
      },
      c.signal,
    );
    return () => {
      c.abort();
      timers.forEach(clearTimeout);
    };
  }, [mint, watch]);
  return (
    <div className={styles.toasts} aria-live="polite">
      {alerts.map((row) => (
        <div className={styles.card} key={row.cursor || row.tradeId}>
          <div className="between">
            <b className={styles.high}>{short(row.wallet)} sold</b>
            {new Date(row.timestampUnix * 1000).toLocaleTimeString()}
            <button
              aria-label="Dismiss"
              onClick={() => set((rows) => rows.filter((r) => r !== row))}
            >
              ×
            </button>
          </div>
          {row.alert}
          <br />
          <small>Watch alert only — no auto-exit</small>
        </div>
      ))}
    </div>
  );
}
