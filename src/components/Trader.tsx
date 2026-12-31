"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Check, Plus, Star, X } from "lucide-react";
import { getDrydockEngine } from "@/lib/engine/adapter";
import {
  valid,
  short,
  groups,
  project,
  percent,
  dev,
  fx,
  cash,
  unit,
  type Move,
  type Snapshot,
} from "@/lib/analysis";
import {
  balance,
  readWatch,
  waiting,
  evaluateAlerts,
  post,
  readAnalytics,
  type Rule,
  type Feed,
} from "@/lib/watchAdapter";
import { compact, history } from "@/lib/chartData";
import {
  usePanelCapabilities,
  panelExclusions,
  SafeSize,
  SellAlerts,
  WhatIf,
  HolderMetrics,
} from "@/app/panel/PanelFeatures";
import { Analytics } from "./Analytics";
import { MarketChart } from "./MarketChart";

export function Loading() {
  return (
    <div role="status" className="loading">
      <i />
      Reading the pool…
    </div>
  );
}
export function Token({
  address,
  initial = [],
  mini = false,
  back,
}: {
  address: string;
  initial?: string[];
  mini?: boolean;
  back?: () => void;
}) {
  const [s, set] = useState<Snapshot>(),
    [error, fail] = useState(""),
    [retry, again] = useState(0),
    [paused, pause] = useState(false);
  const [enriching, enrich] = useState(true);
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const request = { address, candleIntervalSeconds: 300, candleLimit: 1000 };
    async function load(attempt = 0) {
      const r = await getDrydockEngine().loadLiveToken(request);
      if (signal.aborted) return;
      if (!r.ok || r.value.snapshot.source !== "mainnet") {
        if (attempt < 2) {
          timer = setTimeout(() => load(attempt + 1), 800 * (attempt + 1));
          return;
        }
        fail("Pool unavailable. Check the mint and mainnet connection.");
      } else {
        const core = {
          ...r.value.snapshot,
          holders: r.value.snapshot.holders.map((h) => ({
            ...h,
            owner: h.owner || h.wallet!,
          })),
        };
        // Keep the last exclusions while a periodic fast load defers holders.
        set((previous) =>
          mini && previous?.mint === core.mint && !core.holders.length
            ? {
                ...previous,
                ...core,
                holders: previous.holders,
                excluded: previous.excluded,
                holderGroups: previous.holderGroups,
              }
            : core,
        );
        fail("");
        enrich(!core.holders.length);
        if (
          mini &&
          window.parent !== window &&
          location.search.includes("demo=1")
        ) {
          window.parent.postMessage(
            {
              type: "aftershock-candles",
              mint: core.mint,
              candles: core.candles,
            },
            location.origin,
          );
        }
        try {
          const { snapshot } = await post<{ snapshot: Snapshot }>(
            "live/enrich",
            request,
            signal,
          );
          if (!signal.aborted && snapshot.mint === core.mint)
            set({
              ...core,
              excluded: snapshot.excluded ?? core.excluded,
              ...("excludedInventory" in snapshot
                ? { excludedInventory: snapshot.excludedInventory }
                : {}),
              holders: snapshot.holders.map((h) => ({
                ...h,
                owner: h.owner || h.wallet!,
              })),
              holderGroups: snapshot.holderGroups ?? core.holderGroups,
              suspectedBundles: snapshot.suspectedBundles,
              creator: snapshot.creator,
            });
        } catch {
          /* Keep the fast snapshot if holder sources are unavailable. */
        }
        if (signal.aborted) return;
        enrich(false);
      }
      timer = setTimeout(load, 30000);
    }
    if (!paused) timer = setTimeout(load, 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [address, retry, paused, mini]);
  return (
    <>
      {error && (
        <div role="alert">
          {error}{" "}
          <button
            onClick={() => {
              fail("");
              again(retry + 1);
            }}
          >
            Retry
          </button>{" "}
          {back && <button onClick={back}>Change token</button>}
        </div>
      )}
      {mini && !s && error && (
        <a
          className="primary wide"
          href={"/?token=" + address + "&watch="}
          target="_blank"
          rel="noreferrer"
        >
          Open full view <ArrowUpRight size={16} />
        </a>
      )}
      {s ? (
        <Workspace {...{ address, s, initial, mini, back, pause, enriching }} />
      ) : (
        !error && (
          <>
            <Loading />
            {back && <button onClick={back}>Change token</button>}
          </>
        )
      )}
    </>
  );
}
function Workspace({
  address,
  s,
  initial,
  mini,
  back,
  pause,
  enriching,
}: {
  address: string;
  s: Snapshot;
  initial: string[];
  mini: boolean;
  back?: () => void;
  enriching: boolean;
  pause: (v: boolean) => void;
}) {
  const [watch, setWatch] = useState(() =>
      [...new Set(initial.filter(valid))].slice(0, 25),
    ),
    [feed, receive] = useState<Feed>(waiting),
    [rules, setRules] = useState<Rule[]>([]),
    [alert, notify] = useState(""),
    [tab, select] = useState("Wallets"),
    [detail, inspect] = useState("Wallet activity"),
    [wallet, pick] = useState(""),
    [input, write] = useState(""),
    [amount, size] = useState(100),
    [limit, change] = useState("4"),
    [move, show] = useState<Move>(),
    [preview, line] = useState<number>(),
    [stop, toggle] = useState(false),
    [interval, frame] = useState(300),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [table, save] = useState<Record<string, string>>({});
  const [calculatedAt, stamp] = useState<number>();
  const [checking, check] = useState(false),
    [ruleError, ruleFail] = useState(false);
  const [analytics, hydrate] =
      useState<Awaited<ReturnType<typeof readAnalytics>>>(),
    [unavailable, missing] = useState(false);
  const deeper = !mini && detail !== "Wallet activity";
  useEffect(() => {
    if (!deeper) return;
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await readAnalytics(s.mint, c.signal);
        if (c.signal.aborted) return;
        if (data.mint !== s.mint) throw Error();
        hydrate(data);
        missing(false);
      } catch {
        if (c.signal.aborted) return;
        missing(true);
      }
      timer = setTimeout(refresh, 60000);
    }
    refresh();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [deeper, s.mint]);
  const seen = useRef(new Set<string>()),
    serial = useRef(0);
  const bars = useMemo(() => history(s.candles, interval), [s, interval]);
  const flags = usePanelCapabilities(mini);
  const excluded = panelExclusions(s);
  const sellers = watch.filter((w) => !excluded.has(w));
  const all = groups(s, feed, sellers),
    top = all.find((g) => g.kind === "top-holders"),
    holders = s.holders.filter((h) => !excluded.has(h.owner) && +h.amount > 0);
  const activePool = s.pool.dammV2PoolAddress ?? s.pool.poolAddress;
  const markers = useMemo(
    () => feed.trades.filter((t) => t.poolAddress === activePool),
    [activePool, feed.trades],
  );
  const chosen = all.find((g) => g.id === wallet) ?? all[0],
    target = watch.includes(wallet) ? wallet : watch[0];
  const cap = +s.supply * +s.pool.price;
  const url =
    "/?" + new URLSearchParams({ token: s.mint, watch: watch.join(",") });
  useEffect(() => {
    if (!mini && location.pathname + location.search !== url)
      window.history.replaceState(null, "", url);
  }, [url, mini]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    if (!watch.length) return;
    check(true);
    let previous = waiting,
      cycle = 0;
    async function poll() {
      const next = await readWatch(
        s.mint,
        watch,
        controller.signal,
        previous,
        cycle++ % 6 === 0,
      );
      if (controller.signal.aborted) return;
      check(false);
      previous = next;
      receive(next);
      if (watch.length) timer = setTimeout(poll, next.connected ? 6000 : 15000);
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [s.mint, watch]);
  useEffect(() => {
    if (!rules.length || !feed.connected) {
      ruleFail(false);
      return;
    }
    const c = new AbortController();
    evaluateAlerts(s.supply, rules, feed.trades, c.signal)
      .then((results) => {
        if (c.signal.aborted) return;
        ruleFail(false);
        const messages: string[] = [];
        for (const result of results) {
          const id = result.ruleId;
          if (!id) continue;
          if (!result.fired) seen.current.delete(id);
          else if (!seen.current.has(id)) {
            seen.current.add(id);
            messages.push(result.alert);
          }
        }
        if (messages.length)
          notify((old) => [old, ...messages].filter(Boolean).join(" "));
      })
      .catch(() => {
        if (!c.signal.aborted) ruleFail(true);
      });
    return () => c.abort();
  }, [feed, rules, s.supply]);
  function reset() {
    serial.current++;
    wait(false);
    fail("");
    show(undefined);
    line(undefined);
    toggle(false);
    pause(false);
  }
  function flip(key: string) {
    if (!watch.includes(key) && watch.length >= 25)
      return fail("Watch up to 25 wallets at once.");
    reset();
    save({});
    stamp(undefined);
    receive(waiting);
    if (watch.includes(key)) {
      setWatch(watch.filter((w) => w !== key));
      setRules(rules.filter((r) => r.wallet !== key));
      pick("");
    } else {
      setWatch([...watch, key]);
      pick(key);
    }
  }
  async function run(mode: "alert" | "move" | "table") {
    reset();
    const id = serial.current;
    wait(true);
    pause(true);
    try {
      if (mode === "table") {
        const result: Record<string, string> = {};
        for (const w of watch) {
          const group = all.find((g) => g.id === w);
          if (group)
            try {
              result[w] = cash(s, (await project(s, group, 100)).after);
            } catch {
              result[w] = "Unavailable";
            }
          if (serial.current !== id) return;
        }
        save(result);
        stamp(s.fetchedAtUnix);
        pause(false);
      } else {
        const g = mode === "alert" ? all.find((x) => x.id === target) : chosen;
        if (!g) throw Error("A known balance is needed for a preview.");
        const share =
          mode === "alert" ? (+limit * +s.supply) / +g.tokenAmount : amount;
        if (share > 100)
          throw Error("The threshold exceeds this wallet’s current balance.");
        const m = await project(s, g, share);
        if (serial.current !== id) return;
        if (mode === "alert") line(m.after);
        else show(m);
      }
    } catch (e) {
      if (serial.current === id) {
        fail((e as Error).message);
        pause(false);
      }
    } finally {
      if (serial.current === id) wait(false);
    }
  }
  const resetButton = (
    <button className="primary" onClick={reset}>
      Reset to real chart
    </button>
  );
  const status = !watch.length
    ? "Watch a wallet to see its trades."
    : checking
      ? "Loading wallet activity…"
      : !feed.connected
        ? "Wallet feed unavailable. Retrying…"
        : feed.partial
          ? "Partial trade history"
          : "Live wallet feed";
  const activity = (
    <>
      {(!feed.connected || feed.partial || !feed.trades.length) && (
        <p>
          {feed.connected && !feed.trades.length
            ? "No watched trades in recent pool activity."
            : status}
        </p>
      )}
      {feed.trades.slice(0, mini ? 1 : 100).map((t) => (
        <article key={t.id}>
          <small title={t.wallet}>
            {short(t.wallet)} ·{" "}
            {new Date(t.timestampUnix * 1000).toLocaleString()} · {t.side} ·{" "}
            {compact(+t.quoteAmount)} {unit(s)}
          </small>
          <p>{t.explanation || "Explanation unavailable."}</p>
          {t.effects?.pending && <small>Follow-on activity pending</small>}
        </article>
      ))}
    </>
  );
  const panel = (
    <aside>
      <div className="tabs">
        {["Wallets", "What if", "Alerts"].map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              reset();
              select(t);
            }}
          >
            {t}
            {t === "Alerts" && rules.length ? " · " + rules.length : ""}
          </button>
        ))}
      </div>
      {tab === "Wallets" ? (
        <>
          <h3>
            Watched wallets <small>{watch.length}</small>
          </h3>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              const key = input.trim();
              if (!valid(key)) return fail("Enter a valid Solana address.");
              if (!watch.includes(key)) {
                if (watch.length >= 25)
                  return fail("Watch up to 25 wallets at once.");
                flip(key);
              }
              write("");
              fail("");
            }}
          >
            <input
              placeholder="Paste wallet address"
              aria-label="Wallet address"
              value={input}
              onChange={(e) => write(e.target.value)}
            />
            <button aria-label="Watch wallet">
              <Plus size={17} />
            </button>
          </form>
          {watch.map((w) => (
            <button
              key={w}
              className="wallet"
              title={w}
              onClick={() => flip(w)}
            >
              <Star size={14} fill="currentColor" />
              {short(w)}
              <span>
                {balance(s, feed, w) !== undefined
                  ? percent((100 * Number(balance(s, feed, w))) / +s.supply)
                  : "Unknown"}
              </span>
              <X size={14} />
            </button>
          ))}
          {!watch.length && <p>Pick a holder below or paste a wallet.</p>}
          <h3>
            Top holders <small>Supply</small>
          </h3>
          <div className="holders">
            {holders.map((h) => (
              <button
                key={h.owner}
                title={h.owner}
                className="wallet"
                aria-pressed={watch.includes(h.owner)}
                onClick={() => flip(h.owner)}
              >
                {watch.includes(h.owner) ? (
                  <Check size={15} />
                ) : (
                  <Plus size={15} />
                )}
                {mini ? (
                  <div style={{ textAlign: "left", overflowWrap: "anywhere" }}>
                    {short(h.owner)}
                    {h.label && <small> · {h.label}</small>}
                    {flags?.sellLikelihood && <HolderMetrics holder={h} />}
                  </div>
                ) : (
                  short(h.owner)
                )}
                <span>{percent((+h.amount / +s.supply) * 100)}</span>
              </button>
            ))}
            {!holders.length &&
              (enriching ? "Loading holders…" : "No holder data available.")}
          </div>
          {flags?.nonSellerExclusions && excluded.size > 0 && (
            <details>
              <summary>Excluded ({excluded.size})</summary>
              {[...excluded].map(([w, label]) => (
                <p className="between" key={w} title={w}>
                  {short(w)} <small>{label}</small>
                </p>
              ))}
            </details>
          )}
        </>
      ) : tab === "What if" ? (
        <>
          <h3>What if they sell?</h3>
          {flags?.whatIfModes?.includes("instant") ? (
            <WhatIf
              key={sellers.join(",") + activePool}
              address={address}
              mint={s.mint}
              pool={activePool}
              wallets={sellers}
              preferred={wallet}
              modes={flags.whatIfModes}
            />
          ) : chosen ? (
            <>
              <label>
                Seller
                <select
                  value={chosen.id}
                  onChange={(e) => {
                    reset();
                    pick(e.target.value);
                  }}
                >
                  {all.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label} · {percent((+g.tokenAmount / +s.supply) * 100)}
                    </option>
                  ))}
                </select>
              </label>
              <p>Share of their bag</p>
              <div className="chips">
                {[25, 50, 100].map((n) => (
                  <button
                    key={n}
                    aria-pressed={amount === n}
                    onClick={() => {
                      reset();
                      size(n);
                    }}
                  >
                    {n}%
                  </button>
                ))}
              </div>
              <button
                className="primary wide"
                disabled={busy}
                onClick={() => run("move")}
              >
                {busy ? "Calculating…" : "Run what-if"}
              </button>
              {move && (
                <>
                  {mini ? (
                    <>
                      <p>{move.text}</p>
                      <button onClick={reset}>Clear projection</button>
                    </>
                  ) : (
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={stop}
                        onChange={() => toggle(!stop)}
                      />
                      Stop-loss reference (−20%)
                    </label>
                  )}
                </>
              )}
            </>
          ) : (
            <p>Watch a holder with a known balance to run a what-if.</p>
          )}
          {!flags?.whatIfModes &&
            watch.some((w) => !all.some((g) => g.id === w)) && (
              <p>Only wallets with a known positive balance are listed.</p>
            )}
        </>
      ) : (
        <>
          <h3>Alert me if</h3>
          {target ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                seen.current.delete(target);
                setRules([
                  ...rules.filter((r) => r.wallet !== target),
                  { wallet: target, percent: +limit, since: Date.now() / 1000 },
                ]);
                reset();
              }}
            >
              <select
                aria-label="Alert wallet"
                value={target}
                onChange={(e) => {
                  reset();
                  pick(e.target.value);
                }}
              >
                {watch.map((w) => (
                  <option key={w} value={w}>
                    {short(w)}
                  </option>
                ))}
              </select>
              <label className="row">
                sells{" "}
                <input
                  type="number"
                  required
                  aria-label="Alert percent"
                  min=".01"
                  max="100"
                  step=".01"
                  value={limit}
                  onChange={(e) => {
                    reset();
                    change(e.target.value);
                  }}
                />
                % or more of supply in 60s
              </label>
              {!mini && (
                <button
                  type="button"
                  disabled={busy || !(+limit > 0 && +limit <= 100)}
                  onClick={() => run("alert")}
                >
                  Preview on chart
                </button>
              )}
              <button className="primary wide" disabled={busy}>
                {rules.some((r) => r.wallet === target)
                  ? "Update alert"
                  : "Add alert"}
              </button>
            </form>
          ) : (
            <p>Watch a wallet first.</p>
          )}
          <p>{status} · Alerts work while this view is open.</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {(mini || tab === "Alerts") && (
        <>
          <h3>
            Active alerts <small>{rules.length}</small>
          </h3>
          {rules.map((r) => (
            <button
              key={r.wallet}
              className="wallet"
              onClick={() => setRules(rules.filter((x) => x !== r))}
            >
              {short(r.wallet)} ≥ {r.percent}% supply · 60s <X size={14} />
            </button>
          ))}
          {mini && watch.length > 0 && activity}
        </>
      )}
    </aside>
  );
  const head = (
    <div className="token row">
      <b>{s.symbol || short(s.mint)}</b>
      <span title={s.mint}>{short(s.mint)}</span>
      {back && <button onClick={back}>Change token</button>}
    </div>
  );
  const banner = (alert || (ruleError && rules.length > 0)) && (
    <div role="alert">
      {alert || "Alert evaluation unavailable. Retrying…"}
      {alert && <button onClick={() => notify("")}>Dismiss</button>}
    </div>
  );
  if (mini)
    return (
      <>
        {head}
        <div className="between">
          {cash(s, cap)} <span>Creator · {enriching ? "Loading…" : dev(s)}</span>
        </div>
        {banner}
        {flags?.safeSize && <SafeSize address={address} mint={s.mint} />}
        {flags?.sellAlertStream && watch.length > 0 && (
          <SellAlerts
            key={watch.join(",")}
            mint={s.mint}
            watch={watch}
            holders={holders}
          />
        )}
        {panel}
        <a className="primary wide" href={url} target="_blank" rel="noreferrer">
          Open full view <ArrowUpRight size={16} />
        </a>
      </>
    );
  const stats = [
    ["Market cap", cash(s, cap)],
    ["Liquidity · quote reserve", cash(s, +s.pool.quoteReserve)],
    ["Creator holding", enriching ? "Loading…" : dev(s)],
    [
      "Top 10",
      enriching
        ? "Loading…"
        : top
          ? percent((100 * +top.tokenAmount) / +s.supply)
          : "Unknown",
    ],
    [
      "Curve",
      s.pool.migrated ? "Bonded" : percent(s.pool.curveProgressBps / 100),
    ],
  ];
  return (
    <section className="trader">
      {head}
      {banner}
      <div className="stats">
        {stats.map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <div className="split">
        <div className="chart">
          <div className="between">
            <span>
              Market cap · {s.quoteUsd ? "USD" : unit(s)} ·{" "}
              {move || preview ? "Snapshot" : "Mainnet"}{" "}
              {new Date(s.fetchedAtUnix * 1000).toLocaleTimeString()}
            </span>
            <div className="tabs">
              {[300, 900, 3600].map((n, i) => (
                <button
                  key={n}
                  aria-pressed={n === interval}
                  onClick={() => frame(n)}
                >
                  {["5m", "15m", "1h"][i]}
                </button>
              ))}
            </div>
          </div>
          <MarketChart
            bars={bars}
            multiplier={+s.supply * fx(s)}
            trades={markers}
            interval={interval}
            move={
              move && {
                ...move,
                before: move.before * fx(s),
                after: move.after * fx(s),
              }
            }
            threshold={preview && preview * fx(s)}
            stop={move && stop ? move.before * fx(s) * 0.8 : undefined}
          />
          {(move || preview !== undefined) && (
            <div className="outcome between">
              <strong>
                {move?.text ??
                  "At the alert threshold, projected cap is " +
                    cash(s, preview!) +
                    "."}
              </strong>
              {resetButton}
            </div>
          )}
        </div>
        {panel}
      </div>
      <div className="details">
        <div className="tabs">
          {[
            "Wallet activity",
            "Concentration",
            "P&L & flows",
            "Volume",
            "Sell impact",
          ].map((t) => (
            <button
              key={t}
              aria-pressed={detail === t}
              onClick={() => inspect(t)}
            >
              {t}
            </button>
          ))}
        </div>
        {detail === "Wallet activity" ? (
          activity
        ) : (
          <Analytics
            {...{ s, analytics, unavailable, detail, watch, enriching }}
          />
        )}
        {detail === "Sell impact" && watch.length > 0 && (
          <>
            <button disabled={busy} onClick={() => run("table")}>
              Calculate watched wallets separately (100%)
            </button>
            {calculatedAt && (
              <small>
                Based on the pool snapshot at{" "}
                {new Date(calculatedAt * 1000).toLocaleString()}
              </small>
            )}
            <table>
              <thead>
                <tr>
                  <th>Wallet</th>
                  <th>Projected market cap</th>
                </tr>
              </thead>
              <tbody>
                {watch.map((w) => (
                  <tr key={w}>
                    <td>{short(w)}</td>
                    <td>
                      {table[w] ??
                        (all.some((g) => g.id === w) ? "—" : "Balance unknown")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </section>
  );
}
