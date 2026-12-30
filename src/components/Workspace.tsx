import type {
  LiveTokenSnapshot,
  Preset,
  SimulationResult,
} from "@/lib/engine/contract";
import { compact as price, executions, money } from "@/lib/chartData";
import { Model, change, pct, sell, time } from "@/lib/model";
import { Chain, Compare, Props, stress } from "./Chain";
import { Migration, Chart, Holders, Live, range } from "./Charts";
import { Config } from "./Config";
import { Tests, Chips } from "./Home";
import { Amount, engine, useRequest, ErrorText, Select } from "./common";

function jump(target: string) {
  requestAnimationFrame(() =>
    document.getElementById(target)?.scrollIntoView({ block: "start" }),
  );
}
function Results({ r, m }: { r: SimulationResult; m: Model }) {
  const { unit, scenario } = m;
  const rows = executions(r, m.startedMigrated);
  const largest = Math.max(0, ...rows.map((row) => +row.quote));
  return (
    <section className="card stack">
      <h2>Fill history</h2>
      {r.fills.map((f) => {
        const trigger = scenario.steps.find((x) => x.id === f.stepId)?.trigger;
        if (f.side !== "sell" || trigger?.type !== "price-at-or-below")
          return null;
        const average = +f.amountOut / +f.amountIn;
        return (
          <p key={f.stepId}>
            Stop at <b>{price(+trigger.price)}</b> · Average after fees{" "}
            <b>
              {price(average)} {unit}
            </b>{" "}
            ({pct(change(trigger.price, String(average)))} vs trigger)
          </p>
        );
      })}
      <small>
        Simulated · Buys spend {unit} for tokens. Sells and off-chart transfers
        exchange tokens for {unit}. Pool quote is separate from market cap.
      </small>
      {r.skippedSteps.map((x) => (
        <p className="error" key={x.stepId}>
          {scenario.steps.find((y) => y.id === x.stepId)?.label} skipped ·{" "}
          {x.reason}
        </p>
      ))}
      {!r.fills.length ? (
        <p>No trades filled yet.</p>
      ) : (
        <div className="trades">
          <table>
            <thead>
              <tr>
                {[
                  "Time / step",
                  "Side",
                  "Actor",
                  unit,
                  "Tokens",
                  "Price",
                  "Market cap",
                  "Fee",
                  "Impact",
                  "Pool",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ point, fill: f, elapsed, quote, migrated, migration }) => {
                const group = m.actors.find((g) => g.id === f.actorGroupId);
                const step = scenario.steps.find((x) => x.id === f.stepId);
                const buy = f.side === "buy";
                return (
                  <tr key={f.stepId} className={f.side}>
                    <td>
                      <span>
                        {elapsed === undefined ? "—" : "+" + elapsed + "s"}
                      </span>{" "}
                      {step?.label ?? f.stepId}
                    </td>
                    <td>{f.side}</td>
                    <td>
                      {group?.kind === "bundle"
                        ? "Suspected bundle"
                        : (group?.label ?? f.actorGroupId)}
                    </td>
                    <td>
                      <i
                        style={{
                          width: (largest ? (+quote / largest) * 100 : 0) + "%",
                        }}
                      />
                      <Amount value={quote} />
                    </td>
                    <td>
                      <Amount tokens value={buy ? f.amountOut : f.amountIn} />
                    </td>
                    <td title={f.priceAfter}>{price(+f.priceAfter)}</td>
                    <td>
                      {price(+(point?.marketCapQuote ?? +f.priceAfter * m.supply))}
                    </td>
                    <td>
                      <Amount value={f.feeQuote} />
                    </td>
                    <td>{pct(f.priceImpact.impactBps / 100)}</td>
                    <td>
                      {migration
                        ? "DBC → DAMM v2"
                        : migrated
                          ? "DAMM v2"
                          : "DBC"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
export function Workspace({
  s,
  m,
  patch,
  presets,
  snap,
  mock,
  solUsd,
  onSnap,
}: {
  presets: Preset[];
  snap?: LiveTokenSnapshot;
  mock: boolean;
  solUsd?: string;
  onSnap?: (snapshot: LiveTokenSnapshot) => void;
} & Props) {
  const { scenario, unit, seller } = m;
  const quoteUsd =
    unit === "USDC" ? 1 : snap?.quoteUsd ? Number(snap.quoteUsd) : solUsd ? Number(solUsd) : undefined;
  const fee = s.config.feeSchedule;
  const invalid =
    !snap &&
    (!(+s.config.migrationQuoteThreshold > 0) ||
      +s.dev < 0 ||
      (fee.mode !== "fixed" && fee.durationSeconds <= 0) ||
      s.config.dammFeeBps < 0 ||
      s.config.dammFeeBps > 9900 ||
      fee.startingFeeBps > 9900 ||
      fee.endingFeeBps < 25 ||
      fee.startingFeeBps < fee.endingFeeBps ||
      s.config.creatorTradingFeePercentage < 0 ||
      s.config.creatorTradingFeePercentage > 100);
  const bad = scenario.steps.some(
    ({ action: a, trigger: t }) =>
      ("seconds" in t && t.seconds < 0) ||
      ("price" in t && !(+t.price > 0)) ||
      ("marketCapQuote" in t && !(+t.marketCapQuote > 0)) ||
      ("shareBps" in t && (t.shareBps <= 0 || t.shareBps > 10000)) ||
      (a.type === "wait"
        ? a.seconds < 0
        : a.type === "off-chart-sale"
          ? !(+a.tokenAmount > 0 && +a.quoteAmount >= 0) ||
            a.sellerGroupId === a.buyerGroupId
          : a.side === "buy"
            ? !Number(a.amountQuote) || Number(a.amountQuote) < 0
            : a.supplyShareBps !== undefined
              ? a.supplyShareBps <= 0 || a.supplyShareBps > 10000
              : !(Number(a.amountBase) > 0)),
  );
  const { value, error } = useRequest(invalid || bad ? null : scenario, () =>
    engine.runScenario({ scenario }),
  );
  const drift =
    snap &&
    value &&
    value.result.chart[0]?.price !== snap.pool.price &&
    Number(value.result.chart[0]?.price) !== Number(snap.pool.price);
  const r = drift ? undefined : value?.result,
    p = r?.poolAfter;
  const delta = r && p ? change(r.chart[0].price, p.price) : 0;
  const out = r?.fills.reduce(
    (n, f) => n + (f.side === "buy" ? 0 : +f.amountOut),
    0,
  );
  const props = { s, m, patch };
  function shock(share: number) {
    patch({
      share,
      panel: "chain",
      steps: [
        sell(
          "impact",
          seller.id,
          String((m.supply * share) / 100),
          "Supply shock",
        ),
      ],
    });
    jump("results");
  }
  function run(i: number) {
    patch(stress(i, s, m));
    jump(i === 3 ? "controls" : "results");
  }
  return (
    <div className="stack">
      <div id="results" className="row heading">
        <h1>
          {snap?.imageUrl ? (
            // Token image is optional and comes from metadata or the holder report.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={snap.imageUrl}
              alt=""
              width={28}
              height={28}
              style={{ borderRadius: 8, objectFit: "cover" }}
            />
          ) : null}
          {snap ? snap.symbol || snap.name || "Live token" : "Fresh launch"}
        </h1>
        <div className="choices">
          {(snap
            ? (["chain", "compare"] as const)
            : (["config", "chain", "compare"] as const)
          ).map((panel) => (
            <button
              key={panel}
              aria-pressed={s.panel === panel}
              onClick={() => {
                patch({ panel });
                if (matchMedia("(max-width:940px)").matches) jump("controls");
              }}
            >
              {
                {
                  config: "Configure",
                  chain: "Scenario",
                  compare: "Compare exits",
                }[panel]
              }
            </button>
          ))}
        </div>
      </div>
      <div className={"workspace " + (snap ? "paired" : "")}>
        <div className="stack maincol">
          <div className={snap ? "twins" : "stack"}>
            {snap && (
              <Live
                snap={snap}
                unit={unit}
                quoteUsd={quoteUsd}
                onSnapshot={onSnap}
              />
            )}
            <section className="card stack">
              <div className="row">
                <h2>
                  {snap ? "What-if chart" : s.config.ticker + " / " + unit}
                </h2>
                <div className="chart-change">
                  {r && (
                    <strong className={delta < 0 ? "error" : "positive"}>
                      {pct(delta)} spot
                    </strong>
                  )}
                  <span className="tag">Simulated</span>
                </div>
              </div>
              <small>
                Not a forecast · {time(scenario.clockStartUnix!)} ·{" "}
                Later flow{" "}
                {s.flow}
              </small>
              <ErrorText
                message={
                  invalid
                    ? "Check threshold, first buy and fee ranges."
                    : bad
                      ? "Check event amounts and triggers."
                      : drift
                        ? "The engine used a different snapshot. Reload this token."
                        : error
                }
              />
              {!r && !invalid && !bad && !error && !drift && (
                <div className="pending">Updating scenario…</div>
              )}
              {r && p && (
                <>
                  <Chart
                    live={snap}
                    result={r}
                    flow={s.flow}
                    ticker={snap?.symbol || s.config.ticker}
                    supply={m.supply}
                    unit={unit}
                    quoteUsd={quoteUsd}
                    imageUrl={snap?.imageUrl}
                    devId={m.dev?.id}
                    intervalSeconds={snap?.candleIntervalSeconds}
                    onInterval={(seconds) => {
                      if (!snap) return;
                      void engine
                        .pollLiveToken({
                          address: snap.address,
                          candleIntervalSeconds: seconds,
                          candleLimit: 1000,
                        })
                        .then((result) => {
                          if (result.ok) onSnap?.(result.value.snapshot);
                        });
                    }}
                  />
                  <small>
                    Simulated candles come from engine fills. Bars show quote
                    volume.
                  </small>
                  {!snap && !scenario.steps.length && (
                    <div className="starters">
                      <button onClick={() => run(0)}>Dev bag clips</button>
                      <button onClick={() => shock(5)}>5% supply shock</button>
                      <button onClick={() => run(4)}>Buy wave</button>
                    </div>
                  )}
                  <div className="metrics">
                    <div>
                      {p.migrated ? "Quote in pool" : "Quote in curve"}
                      <b>
                        <Amount value={p.quoteReserve} /> {unit}
                      </b>
                    </div>
                    <div>
                      Market cap
                      <b>
                        {quoteUsd ? (
                          money(+p.price * m.supply * quoteUsd, true)
                        ) : (
                          <>
                            <Amount value={+p.price * m.supply} /> {unit}
                          </>
                        )}
                      </b>
                    </div>
                    <div>
                      Sellers receive
                      <b>
                        <Amount value={out!} /> {unit}
                      </b>
                    </div>
                  </div>
                  <p>
                    A holder’s position worth 1 {unit} at the snapshot is now
                    worth <Amount value={1 + delta / 100} /> {unit}. Market cap
                    cannot be withdrawn.
                  </p>
                  <Migration pool={p} />
                </>
              )}
              {r?.fills.some((f) => f.actorGroupId === "me") && (
                <div className="inline">
                  <small>
                    Your trades · paid{" "}
                    <Amount
                      value={r.fills
                        .filter(
                          (f) => f.actorGroupId === "me" && f.side === "buy",
                        )
                        .reduce((a, f) => a + +f.amountIn, 0)}
                    />{" "}
                    {unit} · received after fees{" "}
                    <Amount
                      value={r.fills
                        .filter(
                          (f) => f.actorGroupId === "me" && f.side === "sell",
                        )
                        .reduce((a, f) => a + +f.amountOut, 0)}
                    />{" "}
                    {unit}
                  </small>
                </div>
              )}
              <Select
                label="Later flow"
                value={s.flow}
                options={["none", "quiet", "continuation", "mixed"]}
                onChange={(flow) => patch({ flow })}
              />
              <small>
                {s.flow === "none"
                  ? "Solid line · Instant shock only. No crowd response."
                  : "Estimate — not a forecast. Illustrative 60s range " +
                    range[s.flow].map((x) => pct(x * 100)).join(" to ") +
                    " from final spot. Excluded from fills."}
              </small>
            </section>
          </div>
          {snap && (
            <Holders
              snap={snap}
              hypoTop={s.hypoTop}
              onHypoTop={(hypoTop) => patch({ hypoTop })}
            />
          )}
        </div>
        <aside id="controls" className="stack">
          <button className="secondary jump" onClick={() => jump("results")}>
            ↑ View chart and results
          </button>
          {s.panel === "config" && !snap ? (
            <Config {...props} presets={presets} />
          ) : s.panel === "compare" ? (
            <Compare
              {...props}
              snap={snap}
              quoteUsd={quoteUsd}
              holderGroupsAfter={r?.holderGroupsAfter}
            />
          ) : (
            <Chain {...props} />
          )}
        </aside>
        <div className="stack bottom">
          <section className="stack card">
            <div className="row control">
              <h2>Supply shock</h2>
              {seller ? (
                <Chips
                  share={s.steps[0]?.id === "impact" ? s.share : 0}
                  set={shock}
                />
              ) : (
                <small>No sellable inventory</small>
              )}
            </div>
            <small>
              {snap
                ? "Sells use " +
                  (seller?.label ?? "unavailable inventory") +
                  "."
                : "Test holder and top holders each assume 10% inventory for independent stress tests. Dev clips add a first buy if needed."}{" "}
              Choosing a test replaces the chain.
            </small>
            <Tests
              disabled={
                snap
                  ? [
                      ...(!m.dev || !+m.dev.tokenAmount ? [0, 1] : []),
                      ...(!seller ? [3, 4] : []),
                      ...(!m.top ? [5] : []),
                    ]
                  : []
              }
              run={run}
            />
          </section>
          {r && <Results r={r} m={m} />}
          {mock && (
            <small>
              Mock math approximates migration, ignores segment liquidity and
              dynamic fees, and uses simplified reserves. LP lock is a scenario
              note only.
            </small>
          )}
        </div>
      </div>
    </div>
  );
}
