import type { LaunchConfig, Preset, FeeSchedule } from "@/lib/engine/contract";
import { sol, usdc, State, Patch, num } from "@/lib/model";
import { Field, Select, engine, useRequest, ErrorText } from "./common";

export function Config({
  s,
  patch,
  presets,
}: {
  s: State;
  patch: Patch;
  presets: Preset[];
}) {
  const c = s.config,
    f = c.feeSchedule;
  const edit = (data: Partial<LaunchConfig>) =>
    patch({ config: { ...c, ...data } });
  function fee(change: Partial<FeeSchedule>) {
    const next = { ...f, ...change },
      fixed = next.mode === "fixed";
    if (fixed) {
      next.endingFeeBps = next.startingFeeBps;
      next.durationSeconds = 0;
    } else if (change.mode && !next.durationSeconds) next.durationSeconds = 40;
    next.numberOfPeriods = fixed
      ? 0
      : Math.max(1, Math.min(next.durationSeconds, 40));
    while (
      next.numberOfPeriods > 1 &&
      next.durationSeconds % next.numberOfPeriods
    )
      next.numberOfPeriods--;
    next.periodFrequencySeconds = fixed
      ? 0
      : next.durationSeconds / next.numberOfPeriods;
    next.reductionFactor = fixed
      ? 0
      : Math.round(
          next.mode === "linear"
            ? (next.startingFeeBps - next.endingFeeBps) / next.numberOfPeriods
            : 10000 *
                (1 -
                  (next.endingFeeBps / next.startingFeeBps) **
                    (1 / next.numberOfPeriods)),
        );
    edit({ feeSchedule: next });
  }
  const threshold = +c.migrationQuoteThreshold / 10 ** c.quoteDecimals;
  const quote = useRequest(+s.dev > 0 ? [c, s.dev] : null, () =>
    engine.quoteTrade({
      mode: "design",
      launch: c,
      side: "buy",
      amountQuote: s.dev,
    }),
  );
  return (
    <section className="stack card">
      <h2>Launch settings</h2>
      <div className="choices">
        {presets.map((p) => (
          <button
            key={p.id}
            aria-pressed={p.id === c.id}
            onClick={() => patch({ config: p.config })}
          >
            {p.name}
          </button>
        ))}
      </div>
      <small>
        Preset defaults · {presets.find((p) => p.id === c.id)?.summary}
      </small>
      <div className="fields">
        <label>
          Token name
          <input
            value={c.name}
            onChange={(e) => edit({ name: e.target.value })}
          />
        </label>
        <label>
          Ticker
          <input
            value={c.ticker}
            onChange={(e) => edit({ ticker: e.target.value.toUpperCase() })}
          />
        </label>
        <Select
          label="Quote asset"
          value={c.quoteAsset}
          options={["SOL", "USDC"]}
          onChange={(quoteAsset) => {
            const quoteDecimals = quoteAsset === "SOL" ? 9 : 6;
            edit({
              quoteAsset,
              quoteDecimals,
              quoteMint: quoteDecimals === 9 ? sol : usdc,
              migrationQuoteThreshold: String(
                Math.round(threshold * 10 ** quoteDecimals),
              ),
            });
          }}
        />
        <Field
          label="Migration threshold"
          value={threshold}
          min={10 ** -c.quoteDecimals}
          onChange={(v) =>
            edit({
              migrationQuoteThreshold: String(
                Math.round(+v * 10 ** c.quoteDecimals),
              ),
            })
          }
        />
        <Field
          label="LP lock % · note only"
          min={10}
          max={100}
          value={s.lock}
          onChange={(v) => patch({ lock: +v })}
        />
        <Field
          label="DAMM v2 fee (bps)"
          value={c.dammFeeBps}
          max={9900}
          onChange={(v) => edit({ dammFeeBps: +v })}
        />
      </div>
      <details>
        <summary>
          {c.curve.length} curve segment(s) · {c.percentageSupplyOnMigration}%
          reserved
        </summary>
        {c.curve.map((a, i) => (
          <p key={i}>
            √P ≤ {a.sqrtPrice} · Liquidity {a.liquidity}
          </p>
        ))}
      </details>
      <h3>Trading fees</h3>
      <div className="fields">
        <Select
          label="Schedule"
          options={["fixed", "linear", "exponential"]}
          value={f.mode}
          onChange={(mode) => fee({ mode })}
        />
        <Select
          label="Collect in"
          options={["quote", "output"]}
          value={c.collectFeeMode}
          onChange={(collectFeeMode) => edit({ collectFeeMode })}
        />
        <Field
          label="Starting bps"
          value={f.startingFeeBps}
          min={25}
          max={9900}
          onChange={(v) => fee({ startingFeeBps: +v })}
        />
        <Field
          label="Ending bps"
          disabled={f.mode === "fixed"}
          min={25}
          max={f.startingFeeBps}
          value={f.endingFeeBps}
          onChange={(v) => fee({ endingFeeBps: +v })}
        />
        <Field
          label="Duration (sec)"
          disabled={f.mode === "fixed"}
          value={f.durationSeconds}
          onChange={(v) => fee({ durationSeconds: Math.floor(+v) })}
        />
        <Field
          label="Creator split %"
          max={100}
          value={c.creatorTradingFeePercentage}
          onChange={(v) =>
            edit({
              creatorTradingFeePercentage: +v,
              partnerTradingFeePercentage: 100 - Number(v),
            })
          }
        />
      </div>
      <label className="inline">
        <input
          type="checkbox"
          checked={f.dynamicFeeEnabled}
          onChange={(e) => fee({ dynamicFeeEnabled: e.target.checked })}
        />{" "}
        Dynamic fee
      </label>
      <small>
        Protocol takes 20% first. Of the remaining fees, the partner gets{" "}
        {c.partnerTradingFeePercentage}%. Gross split · creator{" "}
        {num(c.creatorTradingFeePercentage * 0.8)}%, partner{" "}
        {num(c.partnerTradingFeePercentage * 0.8)}%.
      </small>
      <Field
        label={"Dev bag · first buy in fake " + c.quoteAsset}
        value={s.dev}
        onChange={(dev) => patch({ dev })}
      />
      <p>
        {+s.dev > 0
          ? quote.value
            ? num((+quote.value.amountOut / +c.totalSupply) * 100) +
              "% of supply at open"
            : "Waiting for quote…"
          : "Launching alone gives the creator no tokens."}
      </p>
      <ErrorText message={quote.error} />
      <button className="primary" onClick={() => patch({ panel: "chain" })}>
        Build scenario →
      </button>
    </section>
  );
}
