import { useState, useEffect, useRef } from "react";
import {
  Play,
  Pause,
  StepForward,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  X,
  Plus,
} from "lucide-react";
import type {
  PlanRung,
  PlanTrigger,
  FlowShape,
  LaunchPlanResult,
} from "@/lib/launch-plan/types";
import {
  styles,
  locks,
  initialDraft,
  type Draft,
  type Rehearsal,
} from "@/lib/rehearsal";
import { threshold, type Settings, type Edit } from "@/lib/planner";
import type { ListPresetsResponse } from "@/lib/engine/contract";
import { num, dec } from "@/lib/model";
import { summaryAmount, capInput, supplyPercent } from "@/lib/launchFormat";
import { compact } from "@/lib/chartData";
import { Chart } from "./Charts";
import { Fees, names } from "./Controls";
import { Count, Range } from "./controls/Direct";
import { Field } from "./common";

const starters = [
  "Hold",
  "First buy",
  "Time-sliced sells",
  "Market-cap ladder",
  "Bond & dip",
];
const triggers = {
  launch: "Launch",
  "elapsed-seconds": "After",
  "market-cap-at-or-above": "Cap ≥",
  "market-cap-at-or-below": "Cap ≤",
  "at-bond": "At bond",
};
type Side = PlanRung["side"];
const sizeFor = (side: Side, unit: string): PlanRung["size"] =>
  side === "buy"
    ? { kind: "quote", amount: unit === "SOL" ? "0.01" : "10" }
    : { kind: "bag-share-bps", bps: 2500 };
const signed = (n: string) => (+n > 0 ? "+" : "") + summaryAmount(+n);
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <small>{label}</small>
      <b>
        <Count value={value} />
      </b>
    </div>
  );
}
function Rung({
  row,
  index,
  unit,
  open,
  patch,
  remove,
  status,
}: {
  row: PlanRung;
  index: number;
  unit: string;
  open: number;
  patch: (v: Partial<PlanRung>) => void;
  remove: () => void;
  status: string;
}) {
  const { side, trigger: t, size, slice } = row;
  const [editingCap, setEditingCap] = useState(false);
  function trigger(type: PlanTrigger["type"]) {
    patch({
      trigger:
        type === "launch" || type === "at-bond"
          ? { type }
          : type === "elapsed-seconds"
            ? { type, seconds: 60 }
            : {
                type,
                marketCapQuote: dec(
                  open * (type.endsWith("above") ? 2 : 0.7),
                  9,
                ),
              },
    });
  }
  return (
    <div className="rung">
      <div className="inline">
        <span className="index">{index + 1}</span>
        <button
          className={side}
          title="Switch buy or sell"
          onClick={() => {
            const next = side === "buy" ? "sell" : "buy";
            patch({ side: next, size: sizeFor(next, unit) });
          }}
        >
          {side}
        </button>
        <select
          aria-label={"Trigger " + (index + 1)}
          value={t.type}
          onChange={(e) => trigger(e.target.value as PlanTrigger["type"])}
        >
          {Object.entries(triggers).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label className="size">
          <input
            aria-label={"Size " + (index + 1)}
            type="number"
            step="any"
            min={0}
            value={size.kind === "bag-share-bps" ? size.bps / 100 : size.amount}
            onChange={(e) =>
              patch({
                size:
                  side === "buy"
                    ? { kind: "quote", amount: e.target.value }
                    : {
                        kind: "bag-share-bps",
                        bps: Math.round(+e.target.value * 100),
                      },
              })
            }
          />
          {side === "buy" ? unit : "% bag"}
        </label>
        <button aria-label={"Delete rung " + (index + 1)} onClick={remove}>
          <X size={14} />
        </button>
      </div>
      <div className="inline sub">
        {"marketCapQuote" in t && (
          <label className="size">
            <input
              aria-label={"Cap " + (index + 1)}
              type="number"
              step="any"
              value={editingCap ? t.marketCapQuote : capInput(t.marketCapQuote)}

              onBlur={() => setEditingCap(false)}
              onChange={(e) => {
                setEditingCap(true);
                patch({ trigger: { ...t, marketCapQuote: e.target.value } });
              }}
            />
            {unit}
          </label>
        )}
        {t.type === "elapsed-seconds" && (
          <label className="size">
            <input
              aria-label="Delay seconds"
              type="number"
              value={t.seconds}
              onChange={(e) =>
                patch({ trigger: { ...t, seconds: +e.target.value } })
              }
            />
            sec
          </label>
        )}
        {status && <small className="warn">{status}</small>}
        <button
          aria-pressed={!!slice}
          onClick={() =>
            patch({
              slice: slice ? undefined : { count: 4, intervalSeconds: 30 },
            })
          }
        >
          {slice ? "− Slices" : "+ Slice"}
        </button>
      </div>
      {slice && (
        <div className="inline split">
          <Field
            label="Slices"
            min={1}
            max={20}
            value={slice.count}
            onChange={(v) => patch({ slice: { ...slice, count: +v } })}
          />
          <Field
            label="Spacing (sec)"
            min={1}
            value={slice.intervalSeconds}
            onChange={(v) =>
              patch({ slice: { ...slice, intervalSeconds: +v } })
            }
          />
        </div>
      )}
    </div>
  );
}
function Replay({
  r,
  unit,
  usd,
  supply,
  rungs,
  place,
  move,
  retime,
}: {
  r: LaunchPlanResult;
  unit: string;
  usd: number;
  supply: number;
  rungs: PlanRung[];
  place?: (n: number) => void;
  retime: (id: string, n: number) => void;
  move: (id: string, n: number) => void;
}) {
  const total = r.fills.length;
  const [cursor, seek] = useState(total),
    [playing, play] = useState(false);
  useEffect(() => {
    seek(total);
    play(false);
  }, [r, total]);
  useEffect(() => {
    if (!playing) return;
    if (cursor >= total) {
      play(false);
      return;
    }
    const timer = setTimeout(() => seek(cursor + 1), 140);
    return () => clearTimeout(timer);
  }, [playing, cursor, total]);
  const fill = r.fills[cursor - 1];
  function jump(n: number) {
    play(false);
    seek(n);
  }
  return (
    <div className="replay">
      <Chart
        ladder={{ result: r, cursor, rungs, place, move, retime }}
        unit={unit}
        ticker="Launch"
        quoteUsd={usd}
        supply={supply}
        devId="dev-bag"
      />
      <div className="transport inline">
        <button
          disabled={!total}
          onClick={() => {
            if (cursor >= total) seek(0);
            play(!playing);
          }}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
          {playing ? "Pause" : "Play"}
        </button>
        <button
          disabled={!total}
          onClick={() => jump(cursor >= total ? 1 : cursor + 1)}
        >
          <StepForward size={14} />
          Step
        </button>
        <button onClick={() => jump(0)}>
          <RotateCcw size={14} />
          Reset
        </button>
        <input
          aria-label="Replay fill"
          type="range"
          min={0}
          max={total}
          value={Math.min(total, cursor)}
          onChange={(e) => jump(+e.target.value)}
        />
        <span>
          {Math.min(cursor, total)} / {total}
        </span>
        <span className={fill?.side}>
          {fill
            ? num(fill.tSeconds, 1) + "s · " + fill.actor + " " + fill.side
            : total
              ? "Open"
              : "No fills"}
        </span>
      </div>
    </div>
  );
}
export function Launch({
  s,
  edit,
  data,
}: {
  s: Settings;
  edit: Edit;
  data: ListPresetsResponse;
}) {
  const c = s.config,
    unit = c.quoteAsset,
    d = s.rehearsal ?? initialDraft;
  const [value, set] = useState<Rehearsal>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(true),
    [adding, arm] = useState<Side>();
  const list = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const body = JSON.stringify({
    launch: c,
    flow: {
      shape: d.shape,
      seed: d.seed,
      custom: d.shape === "custom" ? d.custom : undefined,
    },
    plan: d.plan,
    starter: d.starter,
    lock: d.lock,
  });
  useEffect(() => {
    const ctrl = new AbortController();
    wait(true);
    fail("");
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/v1/launch-plan", {
          method: "POST",
          body,
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
        });
        const reply = await res.json();
        if (!reply.ok) throw Error(reply.error.message);
        if (!ctrl.signal.aborted) set(reply.value);
      } catch (e) {
        if (!ctrl.signal.aborted)
          fail(e instanceof Error ? e.message : "Unable to load launch");
      } finally {
        if (!ctrl.signal.aborted) wait(false);
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [body]);
  function change(v: Partial<Draft>) {
    arm(undefined);
    edit({ rehearsal: { ...d, ...v } });
  }
  const r = value?.result,
    plan = d.plan ?? value?.starters.find((p) => p.id === d.starter),
    rows = plan?.rungs ?? [];
  const open = Number(r?.chart[0].marketCapQuote);
  function update(rungs: PlanRung[]) {
    change({
      plan: { name: "Custom", summary: "Disclosed creator plan", rungs },
    });
  }
  function patch(id: string, v: Partial<PlanRung>) {
    update(
      rows.map((row) =>
        row.id === id
          ? { ...row, ...v, label: "Creator " + (v.side ?? row.side) }
          : row,
      ),
    );
  }
  function add(side: Side, level?: number) {
    const trigger: PlanTrigger = level
      ? {
          type:
            level >= open ? "market-cap-at-or-above" : "market-cap-at-or-below",
          marketCapQuote: dec(level, 9),
        }
      : side === "buy"
        ? { type: "launch" }
        : { type: "at-bond" };
    update([
      ...rows,
      {
        id: crypto.randomUUID(),
        label: "Creator " + side,
        side,
        trigger,
        size: sizeFor(side, unit),
      },
    ]);
    requestAnimationFrame(() => {
      if (list.current) list.current.scrollTop = list.current.scrollHeight;
    });
  }
  const coverage =
    rows.reduce(
      (n, row) => n + (row.size.kind === "bag-share-bps" ? row.size.bps : 0),
      0,
    ) / 100;
  const first = r?.fills.find((f) => f.actor === "creator" && f.side === "buy");
  const held =
    r?.holderGroupsAfter
      .filter((g) => !g.isPoolInventory)
      .reduce((n, g) => n + +g.tokenAmount, 0) ?? 0;
  const locked =
    r &&
    (d.lock === "Until bond"
      ? !r.bonded
      : d.lock !== "Off" &&
        r.candles.at(-1)!.t - r.chart[0].t < (d.lock === "5m" ? 300 : 60))
      ? +r.creator.remainingBag
      : 0;
  const share = (n: number) =>
    n > 0 && (100 * n) / +c.totalSupply < 0.00005
      ? "<0.0001%"
      : num((100 * n) / +c.totalSupply, 4) + "%";
  const buyer = r?.ordinaryBuyer;
  const custom = (v: Partial<Draft["custom"]>) =>
    change({ custom: { ...d.custom, ...v } });
  return (
    <div
      className={"launch" + (d.shape === "custom" ? " customFlow" : "")}
      aria-busy={busy}
    >
      <dialog ref={dialog}>
        <form method="dialog">
          <button>Done</button>
        </form>
        <h3>Curve settings</h3>
        <Fees s={s} edit={edit} />
      </dialog>
      <div className="token metrics disclosure">
        <div>
          <small>Curve preset</small>
          <div className="inline">
            <select
              aria-label="Curve preset"
              value={c.id}
              onChange={(e) => {
                const config = data.presets.find(
                  (p) => p.id === e.target.value,
                )!.config;
                arm(undefined);
                edit({
                  config,
                  rehearsal:
                    d.plan && config.quoteAsset !== unit
                      ? { ...d, plan: undefined }
                      : d,
                });
              }}
            >
              {data.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {names[p.id] ?? p.name}
                </option>
              ))}
            </select>
            <button
              title="Fees and advanced curve settings"
              aria-label="Curve settings"
              onClick={() => dialog.current?.showModal()}
            >
              <SlidersHorizontal size={15} />
            </button>
          </div>
        </div>
        <Stat label="Graduation" value={compact(threshold(c)) + " " + unit} />
        <Stat
          label="Opening → ending fee"
          value={
            c.feeSchedule.startingFeeBps / 100 +
            "% → " +
            c.feeSchedule.endingFeeBps / 100 +
            "%"
          }
        />
        <Stat
          label={
            "First creator buy" +
            (first ? " · " + num(first.tSeconds, 1) + "s" : "")
          }
          value={
            error || busy
              ? "—"
              : first
                ? compact(+first.amountIn) +
                  " " +
                  unit +
                  " · " +
                  share(+first.amountOut)
                : "None"
          }
        />
        <div title="End balances as a share of total supply. Excludes pool inventory.">
          <Stat
            label="Circulating / locked at end"
            value={
              r && !error && !busy
                ? supplyPercent(held - locked, +c.totalSupply) +
                  " / " +
                  supplyPercent(locked, +c.totalSupply)
                : "—"
            }
          />
        </div>
        <div>
          <small>Creator sell lock</small>
          <div className="inline segments">
            {locks.map((lock) => (
              <button
                key={lock}
                aria-pressed={lock === d.lock}
                onClick={() => change({ lock })}
              >
                {lock}
              </button>
            ))}
          </div>
        </div>
      </div>
      {d.plan && (
        <small className="curveNote">
          Switching between SOL and USDC restores the starter plan.
        </small>
      )}
      {error && (
        <div role="alert" className="error">
          {error} Results paused.
          <button
            onClick={() =>
              edit({
                rehearsal: initialDraft,
                config: data.presets.find((p) => p.id === "bags-default")!
                  .config,
              })
            }
          >
            Reset launch
          </button>
        </div>
      )}
      <div className="desk">
        <div className="canvas">
          <div className="inline scene">
            <select
              aria-label="Launch style"
              title="Launch style"
              value={d.shape}
              onChange={(e) => change({ shape: e.target.value as FlowShape })}
            >
              {Object.entries(styles).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <button
              aria-label={"Shuffle crowd seed " + d.seed}
              title="Shuffle crowd seed"
              onClick={() =>
                change({ seed: Math.floor(Math.random() * 100000) })
              }
            >
              <Shuffle size={14} />
              Seed {d.seed}
            </button>
            <small>
              {busy ? "Updating…" : "B / S  Crowd   ·   D  Creator"}
            </small>
            {(["buy", "sell"] as const).map((side) => (
              <button
                className={side}
                key={side}
                disabled={!r || rows.length >= 12}
                aria-pressed={adding === side}
                onClick={() => arm(adding === side ? undefined : side)}
              >
                <Plus size={14} />
                {side} on chart
              </button>
            ))}
          </div>
          {d.shape === "custom" && (
            <div className="inline tuning">
              <Range
                label="Intensity"
                min={0}
                max={100}
                value={Math.round(d.custom.intensity * 100)}
                unit="%"
                onChange={(n) => custom({ intensity: n / 100 })}
              />
              <Range
                label="Buy mix"
                min={0}
                max={100}
                value={Math.round(d.custom.buyProbability * 100)}
                unit="%"
                onChange={(n) => custom({ buyProbability: n / 100 })}
              />
              <Field
                label="Duration (s)"
                min={30}
                max={3600}
                value={d.custom.durationSeconds}
                onChange={(n) => custom({ durationSeconds: +n })}
              />
            </div>
          )}
          {r && !error ? (
            <Replay
              r={r}
              unit={unit}
              usd={unit === "SOL" ? Number(data.engine.solUsd) || 0 : 0}
              supply={+c.totalSupply}
              rungs={rows}
              place={adding ? (n) => add(adding, n) : undefined}
              retime={(id, n) =>
                patch(id, {
                  trigger:
                    n === 0
                      ? { type: "launch" }
                      : n === r.timeToBondSeconds
                        ? { type: "at-bond" }
                        : { type: "elapsed-seconds", seconds: n },
                })
              }
              move={(id, n) => {
                const row = rows.find((a) => a.id === id);
                if (row && "marketCapQuote" in row.trigger)
                  patch(id, {
                    trigger: { ...row.trigger, marketCapQuote: dec(n, 9) },
                  });
              }}
            />
          ) : (
            <div className="skeleton">
              {error ? "Check plan inputs" : "Rehearsing launch…"}
            </div>
          )}
        </div>
        <aside className="editor">
          <h3>
            Creator plan <small>Disclosed</small>
          </h3>
          <div className="chips">
            {value?.starters.map((p, i) => (
              <button
                key={p.id}
                aria-pressed={!d.plan && d.starter === p.id}
                onClick={() => change({ starter: p.id!, plan: undefined })}
              >
                {starters[i]}
              </button>
            ))}
          </div>
          <small>
            {adding
              ? "Click the chart to place a " + adding + " level."
              : "Drag times or cap lines. Sells use the remaining bag."}
          </small>
          <div className="rungs" ref={list}>
            {rows.map((row, index) => (
              <Rung
                key={row.id}
                row={row}
                index={index}
                unit={unit}
                open={open}
                patch={(v) => patch(row.id, v)}
                remove={() => update(rows.filter((a) => a !== row))}
                status={
                  value?.blocked.includes(row.id)
                    ? "Locked · skipped"
                    : (r?.untriggeredRungs.find((u) => u.rungId === row.id)
                        ?.reason ?? "")
                }
              />
            ))}
          </div>
          <div className="inline extras">
            <button
              disabled={!r || rows.length >= 12}
              onClick={() => add("buy")}
            >
              + Buy
            </button>
            <button
              disabled={!r || rows.length >= 12}
              onClick={() => add("sell")}
            >
              + Sell
            </button>
            <small className={coverage > 100 ? "warn" : ""}>
              {coverage > 100 ? "Over 100% · " : ""}
              {num(coverage, 2)}% planned
            </small>
          </div>
          {d.lock !== "Off" && (
            <small>
              Early sells skip the whole rung, including later slices.
            </small>
          )}
        </aside>
      </div>
      {r && buyer && value && !error && (
        <>
          <div className="buyer metrics">
            <h3>
              Ordinary buyer
              <small>
                {buyer.buyQuote} {unit} at open
              </small>
            </h3>
            <Stat
              label="Tokens received"
              value={summaryAmount(+buyer.tokensBoughtAtOpen)}
            />
            <Stat
              label="Exit at end"
              value={summaryAmount(+buyer.quoteIfSoldAtEnd) + " " + unit}
            />
            <div className={+buyer.pnlQuote >= 0 ? "buy" : "sell"}>
              <Stat
                label="Buyer P&L"
                value={signed(buyer.pnlQuote) + " " + unit}
              />
            </div>
            <Stat label="Sell impact" value={buyer.sellImpactBps / 100 + "%"} />
          </div>
          <div className="worlds">
            {value.comparison.map((w) => (
              <button
                key={w.shape}
                aria-pressed={w.shape === d.shape}
                onClick={() => change({ shape: w.shape })}
              >
                <strong>{styles[w.shape]}</strong>
                <small>
                  {w.bond === null
                    ? "Unbonded"
                    : "Bonded · " + num(w.bond, 1) + "s"}
                  {w.blocked ? " · " + w.blocked + " locked" : ""}
                </small>
                <Stat
                  label="Final cap"
                  value={summaryAmount(+w.cap) + " " + unit}
                />
                <Stat
                  label="Creator proceeds"
                  value={summaryAmount(+w.proceeds) + " " + unit}
                />
                <Stat label="Buyer P&L" value={signed(w.pnl) + " " + unit} />
              </button>
            ))}
          </div>
          <details>
            <summary>Trade ledger · {r.fills.length} fills</summary>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      "Time",
                      "Actor",
                      "Side",
                      unit,
                      "Cap · " + unit,
                      "Rung",
                    ].map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.fills.map((f, i) => (
                    <tr key={i} className={f.side}>
                      <td>{num(f.tSeconds, 2)}s</td>
                      <td>{f.actor}</td>
                      <td>{f.side}</td>
                      <td>
                        {compact(
                          Number(f.side === "buy" ? f.amountIn : f.amountOut),
                        )}
                      </td>
                      <td>{compact(+r.chart[i + 1].marketCapQuote)}</td>
                      <td>
                        {f.rungId
                          ? rows.findIndex((a) => a.id === f.rungId) + 1
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <small>{r.disclaimer}</small>
        </>
      )}
      <a className="credit" href="https://www.tradingview.com/">
        Charts by TradingView ↗
      </a>
    </div>
  );
}
