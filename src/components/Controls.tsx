import { SupplyBar, HolderList, PatternCard } from "./controls/Direct";
import { executions } from "@/lib/chartData";
import type { LaunchConfig, LiveTokenSnapshot } from "@/lib/engine/contract";
import { num, sol, usdc } from "@/lib/model";
import {
  patterns,
  colors,
  type Path,
  sellers,
  devHolding,
  dipBuyAmount,
  threshold,
  type Edit,
  type Settings,
} from "@/lib/planner";
import { Field } from "./common";
type Props = { s: Settings; edit: Edit };
export const names: Record<string, string> = {
  "bags-default": "Bags Default",
  "believe-like": "Believe",
  "studio-like": "Studio",
  "small-practice": "Small practice",
};

export function Fees({ s, edit }: Props) {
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
  return (
    <>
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
type LiveProps = Props & { snap: LiveTokenSnapshot };
export function Wallets({ s, edit, snap }: LiveProps) {
  const { holders, custom, id } = sellers(s, snap);
  const chosen = id === custom.id ? s.wallets : [];
  return holders.length ? (
    <HolderList
      rows={holders.map((h) => {
        const key = h.tokenAccount ?? h.owner;
        return {
          key,
          address: h.owner,
          share: (100 * +h.amount) / +snap.supply,
          selected: chosen.includes(key),
        };
      })}
      onToggle={(key) => {
        const wallets = chosen.includes(key)
          ? chosen.filter((k) => k !== key)
          : [...chosen, key];
        edit({ seller: wallets.length ? custom.id : "", wallets });
      }}
    />
  ) : (
    <small>No individual balances available.</small>
  );
}
export function Trader({
  s,
  edit,
  snap,
  previews,
}: LiveProps & { previews?: Path[] }) {
  const {
    id,
    actor,
    dev,
    top,
    bundles,
    custom,
    inventory,
    other,
    otherAmount,
    largest,
  } = sellers(s, snap);
  const holding = devHolding(snap);
  const quoteUnit =
    snap.pool.quoteMint === sol
      ? "SOL"
      : snap.pool.quoteMint === usdc
        ? "USDC"
        : "quote";
  const dip = dipBuyAmount(s, snap);
  const pct = (v?: string | number) =>
    v === undefined ? undefined : (100 * Number(v)) / +snap.supply;
  const active = s.patterns,
    primary = active[0];
  function select(i: number) {
    edit({ patterns: [i, ...active.filter((n) => n !== i)].slice(0, 3) });
  }
  return (
    <>
      <h3>
        Who sells?{" "}
        <small>{num(pct(actor.tokenAmount) ?? 0, 2)}% of supply</small>
      </h3>
      <SupplyBar
        selected={id}
        onSelect={(seller) => edit({ seller, wallets: [] })}
        segments={[
          { label: "Dev", id: dev?.id, color: "#fa9357", share: holding },
          {
            label: "Top holders",
            id: top?.id,
            color: "#ad8aff",
            share: pct(top?.tokenAmount),
          },
          {
            label: inventory ? "Other" : "Unclassified",
            id: other?.id,
            color: "#e064a8",
            share: pct(otherAmount),
          },
          {
            label: "Pool",
            color: "#595768",
            share: inventory ? pct(inventory) : undefined,
          },
        ]}
      />
      <div className="pickers">
        <details name="seller-picker">
          <summary>Your group · {custom.walletCount}</summary>
          <Wallets {...{ s, edit, snap }} />
        </details>
        {bundles.length > 0 && (
          <details name="seller-picker">
            <summary>Suspected bundles · {bundles.length}</summary>
            <div className="bundleList">
              {bundles.map(({ group: g, data }, i) => (
                <button
                  key={g.id}
                  disabled={!+g.tokenAmount}
                  aria-pressed={id === g.id}
                  onClick={() => edit({ seller: g.id, wallets: [] })}
                >
                  <span>
                    {i + 1}. {g.walletCount} wallets{" "}
                    {data?.source === "same-slot-early-buyers"
                      ? "bought in launch slot (initial amounts)"
                      : data?.source === "rugcheck-insider-graph"
                        ? "linked by transfers"
                        : "possibly linked"}
                  </span>
                  <b>{num(pct(g.tokenAmount) ?? 0, 2)}%</b>
                </button>
              ))}
            </div>
          </details>
        )}
      </div>
      {bundles.length > 0 && (
        <small>
          {bundles.some((b) => b.group.id === id) ? actor.label + " · " : ""}
          Common control is unverified.
        </small>
      )}
      {largest &&
        largest !== dev &&
        largest !== top &&
        largest.kind !== "bundle" && (
          <button
            aria-pressed={id === largest.id}
            onClick={() => edit({ seller: largest.id })}
          >
            {largest.label}
          </button>
        )}
      {other && id === other.id && (
        <small>
          Estimated from supply outside known groups and pool inventory.
        </small>
      )}
      <h3>
        How do they sell? <small>Compare ±</small>
      </h3>
      <div className="patterns">
        {patterns.map((label, i) => {
          const r = previews?.find((p) => p.name === label)?.result;
          const points = r
            ? [
                { t: 0, price: +r.chart[0].price },
                ...executions(r).map((x) => ({
                  t: x.elapsed ?? 0,
                  price: +x.fill.priceAfter,
                })),
              ]
            : [];
          const j = active.indexOf(i);
          return (
            <PatternCard
              key={label}
              label={label}
              points={points}
              primary={primary === i}
              compared={j >= 0}
              color={j === 0 ? "#f381b4" : (colors[j] ?? "#aaa5bb")}
              onSelect={() => select(i)}
              locked={j === 0 || (j > 0 && active.length <= 2)}
              onCompare={() =>
                edit({
                  patterns:
                    j > 0
                      ? active.filter((n) => n !== i)
                      : [...active.slice(0, 2), i],
                })
              }
            />
          );
        })}
      </div>
      {primary === 3 && (
        <div className="inline tuning">
          <Field
            label="Bag %"
            min={1}
            max={100}
            value={s.share}
            onChange={(n) => edit({ share: Math.max(1, Math.min(100, +n)) })}
          />
          <Field
            label="Sells"
            min={1}
            max={20}
            value={s.slices}
            onChange={(n) =>
              edit({ slices: Math.max(1, Math.min(20, Math.round(+n))) })
            }
          />
          <Field
            label="Spacing (s)"
            min={1}
            value={s.delay}
            onChange={(n) => edit({ delay: Math.max(1, Math.round(+n)) })}
          />
        </div>
      )}
      <div
        className="dipBuyers"
        role="group"
        aria-labelledby="dip-buyers-label"
      >
        <div id="dip-buyers-label">Dip buyers between sells · assumed</div>
        <div className="dipOptions">
          {[0, 1, 5, 10].map((n, i) => (
            <button
              type="button"
              key={n}
              aria-pressed={(s.dipBuy ?? 0) === n}
              title={
                n
                  ? n + "% of current pool quote liquidity"
                  : "No assumed buyers"
              }
              onClick={() => edit({ dipBuy: n })}
            >
              {["Off", "Low", "Medium", "High"][i]}
            </button>
          ))}
        </div>
        <small>
          {+dip > 0 ? (
            <>
              Assume buyers spend {num(dip, 6)} {quoteUnit} ({s.dipBuy}% of pool
              liquidity) between sells.
            </>
          ) : null}
        </small>
      </div>
    </>
  );
}
