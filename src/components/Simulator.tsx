import { useMemo, useState } from "react";
import { Pause, Play } from "lucide-react";
import { compact, executions, money } from "@/lib/chartData";
import { num, pct, sol, usdc } from "@/lib/model";
import type {
  LiveTokenSnapshot,
  ListPresetsResponse,
  SimulationResult,
} from "@/lib/engine/contract";
import {
  plans,
  positionAtFill,
  sellers,
  devHolding,
  impact,
  colors,
  type Edit,
  type Settings,
  type Path,
} from "@/lib/planner";
import { engine, Field, useRequest } from "./common";
import { Chart } from "./Charts";
import { Count } from "./controls/Direct";

import { Launch } from "./Launch";
import { Trader, Wallets, short } from "./Controls";

type Props = {
  s: Settings;
  edit: Edit;
  snap?: LiveTokenSnapshot;
  data: ListPresetsResponse;
  paused: boolean;
  toggle: () => void;
  change: () => void;
};
function Metric({
  label,
  value,
  note,
  title,
  animated = false,
}: {
  label: string;
  value: string;
  note?: string;
  title?: string;
  animated?: boolean;
}) {
  return (
    <div title={title}>
      <small>{label}</small>
      <b>{animated ? <Count value={value} /> : value}</b>
      {note && <small className="metricNote">{note}</small>}
    </div>
  );
}
function Token({
  s,
  snap,
  paused,
  toggle,
  change,
  unit,
  usd,
}: Props & { snap: LiveTokenSnapshot; unit: string; usd: number }) {
  const { top, bundles } = sellers(s, snap);
  const holding = devHolding(snap);
  const bundleWallets = new Set(
    bundles.flatMap(({ group }) => group.wallets?.map((w) => w.owner) ?? []),
  );
  const bundleCount =
    bundleWallets.size ||
    bundles.reduce((n, { group }) => n + group.walletCount, 0);
  const [broken, hide] = useState(false);
  const p = snap.pool,
    cap = +p.price * +snap.supply;
  return (
    <div className="token">
      <div className="identity">
        {snap.imageUrl && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={snap.imageUrl}
            referrerPolicy="no-referrer"
            alt=""
            onError={() => hide(true)}
          />
        ) : (
          <i>{(snap.symbol || snap.mint)[0]}</i>
        )}
        <div>
          <b title={snap.name}>
            {[snap.symbol, snap.name !== snap.symbol ? snap.name : ""]
              .filter(Boolean)
              .join(" · ") || "Token"}
          </b>
          <small title={snap.mint}>{short(snap.mint)}</small>
        </div>
        <button
          onClick={toggle}
          aria-label={paused ? "Resume live updates" : "Pause live updates"}
        >
          {paused ? <Play size={13} /> : <Pause size={13} />}
          {paused ? "Paused" : "Live"}
        </button>
        <button onClick={change}>Change token</button>
      </div>
      <div className="metrics">
        <Metric
          animated
          label="Market cap"
          value={usd ? money(cap * usd, true) : compact(cap) + " " + unit}
        />
        <Metric
          animated
          label="Liquidity"
          value={compact(+p.quoteReserve) + " " + unit}
        />
        <Metric
          animated
          label="Dev holding"
          value={
            holding === undefined
              ? "Unknown"
              : holding > 0 && holding < 0.005
                ? "<0.01%"
                : num(holding, 2) + "%"
          }
          note={
            snap.creator?.holdingStatus === "zero"
              ? "Dev holds none"
              : undefined
          }
        />
        <div title="Excludes the dev and pool inventory">
          <Metric
            animated
            label="Top 10 holders"
            value={
              top
                ? num((100 * +top.tokenAmount) / +snap.supply, 2) + "%"
                : "Unknown"
            }
          />
        </div>
        <Metric
          animated
          label="Suspected linked wallets"
          value={
            bundleCount
              ? String(bundleCount)
              : snap.suspectedBundles
                ? "No evidence found"
                : "Unknown"
          }
        />
        <Metric
          label="Curve"
          value={p.migrated ? "DAMM v2" : p.curveProgressBps / 100 + "%"}
        />
      </div>
    </div>
  );
}

function Comparison({
  paths,
  unit,
  supply,
  usd,
  animated = false,
}: {
  paths: Path[];
  unit: string;
  supply: number;
  usd: number;
  animated?: boolean;
}) {
  const flow = paths.find(({ result }) => result.backgroundFlow)?.result
    .backgroundFlow;
  const samePrice = paths.every(
    ({ result }) =>
      !result.skippedSteps.length &&
      result.fills.some((f) => f.side === "sell") &&
      compact(+result.poolAfter.price) ===
        compact(+paths[0].result.poolAfter.price),
  );
  return (
    <>
      <div className="comparison">
        {paths.map(({ name, result: r }, i) => {
          if (!r.fills.length)
            return (
              <section key={name}>
                <strong style={{ color: colors[i] }}>{name}</strong>
                <small>No completed fills</small>
              </section>
            );
          const sales = executions(r).filter((e) => e.fill.side === "sell");
          const first = sales[0]?.fill;
          const duration =
            (sales.at(-1)?.elapsed ?? 0) - (sales[0]?.elapsed ?? 0);
          const cap = +r.poolAfter.price * supply;
          const received = r.fills.reduce(
            (n, a) =>
              a.side === "sell" && a.stepId !== "background-flow"
                ? n + +a.amountOut
                : n,
            0,
          );
          return (
            <section key={name}>
              <strong style={{ color: colors[i] }}>
                {i ? "━ " : "▥ "}
                {name}
              </strong>
              {first && (
                <>
                  <Metric
                    animated={animated}
                    label="First hit"
                    value={pct(
                      (+first.priceAfter / +first.priceBefore - 1) * 100,
                    )}
                  />
                  <Metric
                    label="Time to exit"
                    value={
                      r.skippedSteps.length
                        ? "Incomplete"
                        : duration
                          ? duration + "s"
                          : "Instant"
                    }
                  />
                </>
              )}
              <Metric
                animated={!!unit && animated}
                label="Final impact"
                value={pct(impact(r))}
              />
              <Metric
                animated={animated}
                label="Final cap"
                value={usd ? money(cap * usd, true) : compact(cap) + " " + unit}
              />
              <Metric
                animated={animated}
                label="Seller gets"
                value={compact(received) + " " + unit}
              />
            </section>
          );
        })}
      </div>
      {paths.length > 1 && (
        <small className="comparison-note">
          {flow
            ? flow.label +
              " enter only between sells. The single sale stays unchanged."
            : samePrice
              ? "Same final price with no new buyers — slicing changes how fast the drop hits and when a stop loss triggers."
              : "Compare the first drop and the total impact. No new buyers enter between sales."}
        </small>
      )}
    </>
  );
}
function Position({
  s,
  edit,
  paths,
  unit,
  usd,
}: {
  s: Settings;
  edit: Edit;
  paths: Path[];
  unit: string;
  usd: number;
}) {
  const { exit, profit, trigger } = positionAtFill(paths[0].result, s);
  return (
    <div className="position inline">
      <Field
        label={"Size · " + unit}
        value={s.size}
        onChange={(v) => edit({ size: Math.abs(+v) })}
      />
      <div>
        <small>{trigger ?? "Held to end"} · Est. exit</small>
        <b>
          {compact(exit)} {unit}
        </b>
      </div>
      <div>
        <small>Est. P&amp;L</small>
        <b className={profit < 0 ? "sell" : "buy"}>
          {compact(profit)} {unit}{" "}
          {usd ? " · " + money(profit * usd, true) : ""}
        </b>
      </div>
      <small>
        Drag stop loss and take profit on the chart.
        <br />
        Primary path · before your fees and slippage.
      </small>
    </div>
  );
}
function Trades({ r, unit }: { r: SimulationResult; unit: string }) {
  const amounts = r.fills.map(
    (f) => +(f.side === "buy" ? f.amountIn : f.amountOut),
  );
  const max = Math.max(...amounts);
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {["Step", "Side", "Wallet", unit, "Price · " + unit, "Impact"].map(
              (x) => (
                <th key={x}>{x}</th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {r.fills.map((f, i) => (
            <tr key={i} className={f.side}>
              <td>{i + 1}</td>
              <td>{f.side}</td>
              <td>
                {f.stepId === "background-flow"
                  ? (r.backgroundFlow?.label ?? "Assumed background flow")
                  : (r.holderGroupsAfter.find((g) => g.id === f.actorGroupId)
                      ?.label ?? f.actorGroupId)}
              </td>
              <td
                style={{
                  background:
                    "linear-gradient(90deg, var(--tint) " +
                    (100 * amounts[i]) / max +
                    "%, transparent 0)",
                }}
              >
                {compact(amounts[i])}
              </td>
              <td>{compact(+f.priceAfter)}</td>
              <td>{pct(f.priceImpact.impactBps / 100)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Simulator(props: Props) {
  return props.snap ? (
    <TraderDesk {...props} snap={props.snap} />
  ) : (
    <Launch {...props} />
  );
}
function TraderDesk(props: Props & { snap: LiveTokenSnapshot }) {
  const { s, snap, data, edit } = props;
  const [expanded, expand] = useState(false),
    [holders, tab] = useState(false),
    [retry, bump] = useState(0);
  const unit =
    snap.pool.quoteMint === sol
      ? "SOL"
      : snap.pool.quoteMint === usdc
        ? "USDC"
        : "quote";
  const usd =
    unit === "SOL" ? Number(snap?.solUsd ?? data.engine.solUsd) || 0 : 0;
  const supply = +snap.supply;
  const [frame, setFrame] = useState(300);
  const runs = plans(
    s.steps.length ? s : { ...s, patterns: [0, 1, 2, 3] },
    snap,
  );
  const { value: previews, error } = useRequest<Path[]>(
    runs.length ? [runs, snap.fetchedAtUnix, retry] : null,
    async () => {
      const responses = await Promise.all(
        runs.map(({ scenario }) => engine.runScenario({ scenario })),
      );
      const value: Path[] = [];
      for (const [i, response] of responses.entries()) {
        if (!response.ok) return response;
        value.push({ name: runs[i].name, result: response.value.result });
      }
      return { ok: true, value };
    },
  );
  const paths = useMemo(
    () =>
      s.steps.length
        ? previews
        : previews && s.patterns.map((i) => previews[i]),
    [previews, s.patterns, s.steps.length],
  );
  const r = paths?.[0]?.result;
  const actor = sellers(s, snap).actor;
  const failed = paths?.every((path) => !path.result.fills.length);
  const missing =
    snap &&
    s.seller === "selected" &&
    sellers(s, snap).custom.walletCount !== s.wallets.length;
  return (
    <>
      {snap && <Token {...props} snap={snap} unit={unit} usd={usd} />}
      {s.steps.length > 0 && (
        <div className="error">
          Showing shared steps. Editing setup starts a new scenario.
          <button onClick={() => edit({ steps: [] })}>Reset</button>
        </div>
      )}
      {missing && (
        <p role="alert">
          Some selected wallets are missing from this snapshot. Only available
          balances are included.
        </p>
      )}
      <div className={"desk trader" + (s.position ? " tracking" : "")}>
        <button
          className="mobileSettings"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          Who sells · {actor?.label} {expanded ? "−" : "+"}
        </button>
        <aside className={expanded ? "expanded" : ""}>
          <Trader {...{ snap, s, edit, previews }} />
          <button
            className="positionToggle"
            aria-pressed={s.position}
            onClick={() => edit({ position: !s.position })}
          >
            My position <span>{s.position ? "On" : "Off"}</span>
          </button>
        </aside>
        <div className="results">
          {error ? (
            <div role="alert" className="error">
              {error}
              <button onClick={() => bump(retry + 1)}>Retry</button>
            </div>
          ) : !paths && runs.length ? (
            <div className="skeleton" role="status">
              Simulating trades…
            </div>
          ) : (
            <>
              {failed ? (
                <div className="error" role="alert">
                  No trades completed.{" "}
                  {r?.skippedSteps[0]?.reason || "Check the selected inputs."}
                </div>
              ) : (
                paths?.map(({ result, name }) =>
                  result.skippedSteps.length ? (
                    <div role="alert" className="error" key={name}>
                      {name} · {result.skippedSteps.length} skipped.{" "}
                      {result.skippedSteps[0].reason} Results include completed
                      fills only.
                    </div>
                  ) : null,
                )
              )}
              {snap &&
                paths?.some(
                  (x) => x.result.chart[0].t !== snap.fetchedAtUnix,
                ) && (
                  <small>
                    The engine reloaded the pool. Results use a newer starting
                    snapshot.
                  </small>
                )}
              {snap && !snap.candles.length && (
                <small>
                  Live history unavailable. Simulations start at pool spot.
                </small>
              )}
              {(r || snap) && (
                <Chart
                  live={snap}
                  intervalSeconds={frame}
                  onInterval={setFrame}
                  result={r}
                  paths={paths}
                  ticker={
                    snap ? snap.symbol || short(snap.mint) : s.config.ticker
                  }
                  unit={unit}
                  supply={supply}
                  quoteUsd={usd || undefined}
                  limits={
                    r && s.position
                      ? {
                          stop: s.stop,
                          take: s.take,
                          change: (v) => edit(v),
                        }
                      : undefined
                  }
                />
              )}
              {s.position && paths && r?.fills.length ? (
                <Position {...{ s, edit, paths, unit, usd }} />
              ) : null}
              {!failed && r && paths && (
                <Comparison {...{ paths, unit, supply, usd }} animated />
              )}

              {!runs.length && (
                <small>Select a holder with an available balance.</small>
              )}
            </>
          )}
          <details>
            <summary>Trades &amp; holders</summary>
            <div className="tabs">
              <button aria-pressed={!holders} onClick={() => tab(false)}>
                Trades
              </button>
              <button aria-pressed={holders} onClick={() => tab(true)}>
                Holders
              </button>
            </div>
            {holders ? (
              <Wallets {...{ s, edit, snap }} />
            ) : r?.fills.length ? (
              <Trades {...{ r, unit }} />
            ) : (
              <small>No completed trades.</small>
            )}
          </details>{" "}
          <a className="credit" href="https://www.tradingview.com/">
            Charts by TradingView ↗
          </a>
        </div>
      </div>
    </>
  );
}
