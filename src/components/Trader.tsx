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
  matches,
  type Rule,
  type Feed,
} from "@/lib/watchAdapter";
import { compact, history } from "@/lib/chartData";
import { MarketChart } from "./MarketChart";

export function Loading() {
  return (
    <div role="status" className="loading">
      <i />
      Reading the pool and holders…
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
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function load() {
      const r = await getDrydockEngine().loadLiveToken({
        address,
        candleIntervalSeconds: 300,
        candleLimit: 1000,
      });
      if (!active) return;
      if (r.ok && r.value.snapshot.source === "mainnet") {
        set(r.value.snapshot);
        fail("");
      } else fail("Pool unavailable. Check the mint and mainnet connection.");
      if (!paused) timer = setTimeout(load, 30000);
    }
    if (!paused) load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address, retry, paused]);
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
        <Workspace {...{ s, initial, mini, back, pause }} />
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
  s,
  initial,
  mini,
  back,
  pause,
}: {
  s: Snapshot;
  initial: string[];
  mini: boolean;
  back?: () => void;
  pause: (v: boolean) => void;
}) {
  const [watch, setWatch] = useState(() => [...new Set(initial.filter(valid))]),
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
  const seen = useRef(new Set<string>()),
    serial = useRef(0);
  const bars = useMemo(() => history(s.candles, interval), [s, interval]);
  const all = groups(s, feed, watch),
    top = all.find((g) => g.kind === "top-holders"),
    holders = s.holders.filter((h) => !h.isPoolInventory);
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
    async function poll() {
      const next = await readWatch(s.mint, watch, controller.signal);
      if (controller.signal.aborted) return;
      receive(next);
      if (watch.length)
        timer = setTimeout(poll, next.connected ? 10000 : 30000);
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [s.mint, watch]);
  useEffect(() => {
    for (const trade of feed.trades)
      if (!seen.current.has(trade.id) && rules.some((r) => matches(r, trade))) {
        seen.current.add(trade.id);
        notify(
          short(trade.wallet) +
            " sold " +
            percent(trade.bagPercent!) +
            " of its bag.",
        );
      }
  }, [feed, rules]);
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
        const m = await project(s, g, mode === "alert" ? +limit : amount);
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
  const status = feed.connected
    ? "Live wallet feed"
    : "Waiting for live wallet feed";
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
              if (!watch.includes(key)) flip(key);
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
                {short(h.owner)}
                <span>{percent((+h.amount / +s.supply) * 100)}</span>
              </button>
            ))}
            {!holders.length && "No holder data available."}
          </div>
        </>
      ) : tab === "What if" ? (
        <>
          <h3>What if they sell?</h3>
          {chosen ? (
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
          {watch.some((w) => !all.some((g) => g.id === w)) && (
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
                % or more of its bag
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
              {short(r.wallet)} ≥ {r.percent}% <X size={14} />
            </button>
          ))}
          {mini && !feed.connected && <small>{status}</small>}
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
  const banner = alert && (
    <div role="alert">
      {alert}
      <button onClick={() => notify("")}>Dismiss</button>
    </div>
  );
  if (mini)
    return (
      <>
        {head}
        <div className="between">
          {cash(s, cap)} <span>Dev · {dev(s)}</span>
        </div>
        {banner}
        {panel}
        <a className="primary wide" href={url} target="_blank" rel="noreferrer">
          Open full view <ArrowUpRight size={16} />
        </a>
      </>
    );
  const stats = [
    ["Market cap", cash(s, cap)],
    ["Liquidity · quote reserve", cash(s, +s.pool.quoteReserve)],
    ["Dev holding", dev(s)],
    ["Top 10", top ? percent((100 * +top.tokenAmount) / +s.supply) : "Unknown"],
    [
      "Curve",
      s.pool.migrated ? "Bonded" : percent(s.pool.curveProgressBps / 100),
    ],
  ];
  const volume = (rows: typeof bars) =>
    compact(rows.reduce((a, b) => a + b.volume, 0));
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
            trades={feed.trades}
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
          feed.trades.length ? (
            feed.trades.map((t) => (
              <p key={t.id}>
                {new Date(t.unix * 1000).toLocaleString()} · {short(t.wallet)} ·{" "}
                {t.side === "buy" ? "Bought" : "Sold"}{" "}
                {Number.isFinite(t.volumeQuote) &&
                  compact(t.volumeQuote!) + " " + unit(s)}{" "}
                · {t.explanation || "Impact unavailable"}
              </p>
            ))
          ) : (
            <p>
              {feed.connected
                ? "No watched trades reported."
                : "Live wallet trade feed connects when backend watch is active."}
            </p>
          )
        ) : detail === "Concentration" ? (
          <>
            <p>
              Top 10 excluding developer and pool inventory · {stats[3][1]}{" "}
              &nbsp; Dev · {dev(s)}
            </p>
            <details>
              <summary>
                Suspected linked wallets ({s.suspectedBundles?.length ?? 0}{" "}
                groups)
              </summary>
              <p>
                Shared activity can suggest a link. It does not prove common
                ownership.
              </p>
              {s.suspectedBundles?.map((b, i) => (
                <p key={i}>
                  {b.evidence.join(" · ")}{" "}
                  {b.wallets.map((w) => short(w.owner)).join(", ")}
                </p>
              ))}
            </details>
          </>
        ) : detail === "Volume" ? (
          bars.length ? (
            <p>
              Last {bars.length} candles · {volume(bars)} {unit(s)} total &nbsp;
              / &nbsp; Up candles {volume(bars.filter((b) => b.close > b.open))}{" "}
              · Down {volume(bars.filter((b) => b.close < b.open))} · Flat{" "}
              {volume(bars.filter((b) => b.close === b.open))}
            </p>
          ) : (
            <p>No volume data.</p>
          )
        ) : !watch.length ? (
          <p>Watch a wallet to see this analysis.</p>
        ) : detail === "P&L & flows" ? (
          <>
            {!feed.connected && <p>{status}</p>}
            {watch.map((w) => {
              const data = feed.wallets[w];
              return (
                <p key={w}>
                  {short(w)} · P&L{" "}
                  {data?.pnlQuote != null ? cash(s, data.pnlQuote) : "Unknown"}{" "}
                  · Net flow{" "}
                  {data?.netFlowQuote != null
                    ? cash(s, data.netFlowQuote)
                    : "Unknown"}
                </p>
              );
            })}
          </>
        ) : (
          <>
            <button disabled={busy} onClick={() => run("table")}>
              Calculate separate 100% sales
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
