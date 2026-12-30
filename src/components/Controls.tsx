import type {
  LaunchConfig,
  LiveTokenSnapshot,
  Preset,
  SimulationResult,
} from "@/lib/engine/contract";
import { num } from "@/lib/model";
import {
  patterns,
  sellers,
  threshold,
  type Edit,
  type Settings,
} from "@/lib/planner";
import { Field } from "./common";
type Props = { s: Settings; edit: Edit };
const names: Record<string, string> = {
  "bags-default": "Bags Default",
  "believe-like": "Believe",
  "studio-like": "Studio",
  "small-practice": "Small practice",
};

export function Design({
  s,
  edit,
  presets,
  r,
}: { presets: Preset[]; r?: SimulationResult } & Props) {
  const c = s.config,
    f = c.feeSchedule,
    unit = c.quoteAsset;
  const update = (v: Partial<LaunchConfig>) => edit({ config: { ...c, ...v } });
  function fee(v: Partial<typeof f>) {
    const next = { ...f, ...v };
    if (next.mode === "fixed") {
      next.endingFeeBps = next.startingFeeBps;
      next.durationSeconds = 0;
      next.numberOfPeriods = 0;
    } else {
      next.durationSeconds = Math.max(
        1,
        Math.round(next.durationSeconds || 60),
      );
      next.numberOfPeriods = Math.min(next.durationSeconds, 30);
      while (next.durationSeconds % next.numberOfPeriods)
        next.numberOfPeriods--;
    }
    next.periodFrequencySeconds = next.numberOfPeriods
      ? next.durationSeconds / next.numberOfPeriods
      : 0;
    next.reductionFactor = !next.numberOfPeriods
      ? 0
      : Math.round(
          next.mode === "linear"
            ? (next.startingFeeBps - next.endingFeeBps) / next.numberOfPeriods
            : 10000 *
                (1 -
                  (next.endingFeeBps / next.startingFeeBps) **
                    (1 / next.numberOfPeriods)),
        );
    update({ feeSchedule: next });
  }
  const spread = ["dev-bag", "early", "retail"].map(
    (id) =>
      (100 *
        (r?.fills
          .filter((a) => a.actorGroupId === id && a.side === "buy")
          .reduce((n, a) => n + +a.amountOut, 0) ?? 0)) /
      +c.totalSupply,
  );
  return (
    <>
      <h3>1. Curve preset</h3>
      <div className="grid2">
        {Object.entries(names).map(([id, label]) => {
          const config = presets.find((p) => p.id === id)?.config;
          return (
            <button
              key={id}
              disabled={!config}
              aria-pressed={id === c.id}
              onClick={() => {
                if (config)
                  edit({
                    config,
                    dev:
                      unit === config.quoteAsset &&
                      threshold(config) > 1 &&
                      threshold(c) > 1
                        ? s.dev
                        : threshold(config) < 1
                          ? "0.005"
                          : config.quoteAsset === "USDC"
                            ? "300"
                            : "2",
                  });
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
      <small>
        {num(threshold(c), 2)} {unit} to migrate · {f.startingFeeBps / 100}%
        opening fee
      </small>
      <h3>2. Early supply</h3>
      <Field
        label={"Dev buy · " + unit}
        value={s.dev}
        onChange={(dev) => edit({ dev })}
      />
      <label>
        Early share of non-dev buys · {s.early}%
        <input
          type="range"
          min={1}
          max={95}
          value={s.early}
          onChange={(e) => edit({ early: +e.target.value })}
        />
      </label>
      <small>Supply held before sales</small>
      <div className="spread">
        {spread.map((x, i) => (
          <i key={i} style={{ width: x + "%" }} />
        ))}
      </div>
      <div className="shares">
        {["Dev", "Early", "Retail"].map((name, i) => (
          <span key={i}>
            {name} {r ? num(spread[i], 1) + "%" : "—"}
          </span>
        ))}
      </div>
      <h3>3. Fees</h3>
      <Field
        label="Opening fee (%)"
        min={0.25}
        max={99}
        value={f.startingFeeBps / 100}
        onChange={(v) => fee({ startingFeeBps: Math.round(+v * 100) })}
      />
      <details>
        <summary>Advanced</summary>
        <Field
          label={"Migration threshold · " + unit}
          value={threshold(c)}
          onChange={(v) =>
            update({
              migrationQuoteThreshold: String(
                Math.round(+v * 10 ** c.quoteDecimals),
              ),
            })
          }
        />
        <label>
          Fee schedule
          <select
            value={f.mode}
            onChange={(e) => fee({ mode: e.target.value as typeof f.mode })}
          >
            <option value="fixed">Fixed</option>
            <option value="linear">Linear</option>
            <option value="exponential">Exponential</option>
          </select>
        </label>
        {f.mode !== "fixed" && (
          <>
            <Field
              label="Ending fee (%)"
              value={f.endingFeeBps / 100}
              onChange={(v) => fee({ endingFeeBps: Math.round(+v * 100) })}
            />
            <Field
              label="Duration (seconds)"
              value={f.durationSeconds}
              onChange={(v) => fee({ durationSeconds: +v })}
            />
          </>
        )}
        <label>
          <input
            type="checkbox"
            checked={f.dynamicFeeEnabled}
            onChange={() => fee({ dynamicFeeEnabled: !f.dynamicFeeEnabled })}
          />{" "}
          Dynamic fee
        </label>
        <Field
          label="DAMM v2 fee (%)"
          value={c.dammFeeBps / 100}
          onChange={(v) => update({ dammFeeBps: Math.round(+v * 100) })}
        />
        <details>
          <summary>Curve segments ({c.curve.length})</summary>
          {c.curve.map((a, i) => (
            <div key={i}>
              {(["sqrtPrice", "liquidity"] as const).map((k) => (
                <label key={k}>
                  {i + 1} · {k === "sqrtPrice" ? "Upper √price" : "Liquidity"}
                  <input
                    value={a[k]}
                    inputMode="numeric"
                    onChange={(e) => {
                      if (/^\d*$/.test(e.target.value))
                        update({
                          curve: c.curve.map((b, j) =>
                            i === j ? { ...b, [k]: e.target.value } : b,
                          ),
                        });
                    }}
                  />
                </label>
              ))}
            </div>
          ))}
        </details>
      </details>
    </>
  );
}
export const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
export function Wallets({
  s,
  edit,
  snap,
}: Props & { snap: LiveTokenSnapshot }) {
  const { holders, custom } = sellers(s, snap);
  return (
    <>
      {!custom.walletCount && holders.length > 0 ? (
        <small>
          Select 1 or more wallets below to group as a suspected bundle.
        </small>
      ) : (
        <small>
          {custom.walletCount} selected ·{" "}
          {num((+custom.tokenAmount / +snap.supply) * 100, 3)}% of supply
        </small>
      )}
      <div className="wallets">
        {holders.length ? (
          holders.map((h) => {
            const key = h.tokenAccount ?? h.owner,
              checked = s.wallets.includes(key);
            return (
              <label key={key} title={h.owner}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    edit({
                      seller: custom.id,
                      wallets: checked
                        ? s.wallets.filter((k) => k !== key)
                        : [...s.wallets, key],
                    })
                  }
                />
                {short(h.owner)}{" "}
                <b>{num((+h.amount / +snap.supply) * 100, 3)}%</b>
              </label>
            );
          })
        ) : (
          <small>Wallet data is unavailable for this pool.</small>
        )}
      </div>
    </>
  );
}
export function Trader({ s, edit, snap }: Props & { snap: LiveTokenSnapshot }) {
  const { id, dev, top, bundle, custom } = sellers(s, snap);
  const active = s.patterns;
  return (
    <>
      <h3>1. Who sells?</h3>
      {(
        [
          ["Dev", dev],
          ["Top holders", top],
          ...(bundle ? [["Flagged bundle", bundle] as const] : []),
          ["Custom group", custom],
        ] as const
      ).map(([label, g]) => (
        <button
          className="option"
          key={label}
          disabled={!g}
          aria-pressed={g?.id === id}
          onClick={() => edit({ seller: g?.id })}
        >
          {label}
          <small>
            {g
              ? num((+g.tokenAmount / +snap.supply) * 100, 2) + "%"
              : "Unavailable"}
          </small>
        </button>
      ))}
      {id === custom.id && <Wallets {...{ s, edit, snap }} />}
      <h3>2. How do they sell?</h3>
      <small>Pick the candles. Check up to two more paths to compare.</small>
      {patterns.map((name, i) => {
        const chosen = active.includes(i);
        return (
          <div className="pattern" key={i}>
            <button
              aria-pressed={active[0] === i}
              onClick={() =>
                edit({
                  patterns: [i, ...active.filter((x) => x !== i)].slice(0, 3),
                })
              }
            >
              {name}
              <small>
                {
                  [
                    "One sale",
                    "4 sales · 30s apart",
                    "Two sales · 90s apart",
                    "Set size and timing",
                  ][i]
                }
              </small>
            </button>
            <input
              type="checkbox"
              aria-label={"Compare " + name}
              checked={chosen}
              disabled={i === active[0] || (!chosen && active.length === 3)}
              onChange={() =>
                edit({
                  patterns: chosen
                    ? active.filter((x) => x !== i)
                    : [...active, i],
                })
              }
            />
          </div>
        );
      })}
      {active.includes(3) && (
        <>
          <Field
            label="Bag to sell (%)"
            value={s.share}
            min={1}
            max={100}
            onChange={(v) => edit({ share: Math.max(1, Math.min(100, +v)) })}
          />
          <Field
            label="Slices"
            min={1}
            max={20}
            value={s.slices}
            onChange={(v) =>
              edit({ slices: Math.max(1, Math.min(20, Math.round(+v))) })
            }
          />
          <Field
            label="Delay (seconds)"
            min={1}
            value={s.delay}
            onChange={(v) => edit({ delay: Math.max(1, Math.round(+v)) })}
          />
        </>
      )}
    </>
  );
}
