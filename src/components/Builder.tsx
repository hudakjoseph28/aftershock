"use client";
import { useEffect, useMemo, useState } from "react";
import { getDrydockEngine } from "@/lib/engine/adapter";
import type { Fill } from "@/lib/engine/contract";
import type { LaunchPlanResult } from "@/lib/launch-plan/types";
import { compact } from "@/lib/chartData";
import { percent } from "@/lib/analysis";
import { MarketChart } from "./MarketChart";
const labels = {
  snipers: "Snipers",
  trim: "Early sellers / clippers",
  bond: "Bond dip",
  slices: "Time-sliced sells",
  wave: "Buy wave",
};
const descriptions = {
  snipers: "Fast buyers made seven purchases",
  trim: "Early buyers sold half their bags",
  bond: "Holders sold into the bonded pool",
  slices:
    "The creator sold 10% of the remaining bag every 15 seconds for five sales",
  wave: "A wave of crowd trades arrived",
};
type Key = keyof typeof labels;
export function Builder({ initial = "10" }: { initial?: string }) {
  const [buy, set] = useState(initial),
    [conditions, add] = useState<Key[]>([]),
    [fills, update] = useState<Fill[]>([]),
    [supply, total] = useState(0),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [cursor, seek] = useState(0),
    [playing, play] = useState(false),
    [summary, say] = useState("");
  const bars = useMemo(
    () =>
      fills.slice(0, cursor).map((f, i) => ({
        t: (i + 1) * 60,
        open: +f.priceBefore,
        close: +f.priceAfter,
        high: Math.max(+f.priceBefore, +f.priceAfter),
        low: Math.min(+f.priceBefore, +f.priceAfter),
        volume: +(f.side === "buy" ? f.amountIn : f.amountOut),
      })),
    [fills, cursor],
  );
  useEffect(() => {
    if (!playing) return;
    if (cursor >= fills.length) {
      play(false);
      return;
    }
    const timer = setTimeout(() => seek(cursor + 1), 320);
    return () => clearTimeout(timer);
  }, [playing, cursor, fills]);
  async function run(key?: Key) {
    wait(true);
    fail("");
    play(false);
    try {
      let next: Fill[];
      if (!key) {
        const result = await getDrydockEngine().listPresets();
        const launch =
          result.ok &&
          result.value.presets.find((p) => p.id === "bags-default")?.config;
        if (!launch) throw Error("Could not load the launch curve.");
        const response = await fetch("/v1/launch-plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            launch,
            flow: { shape: "early-wallets-trim", seed: 42 },
            plan: {
              name: "Opening",
              summary: "Creator buy",
              rungs: [
                {
                  id: "creator",
                  label: "Creator",
                  side: "buy",
                  size: { kind: "quote", amount: buy },
                  trigger: { type: "launch" },
                },
              ],
            },
          }),
        });
        const body = await response.json();
        if (!body.ok) throw Error(body.error.message);
        const r: LaunchPlanResult = body.value.result;
        if (r.fills[0]?.actor !== "creator" || r.fills.length < 6)
          throw Error(
            "This creator buy could not fill. Try a different amount.",
          );
        total(+launch.totalSupply);
        next = r.fills.slice(0, 6);
        say("The creator bought first, followed by five crowd buys.");
      } else {
        const sequence = [...conditions, key];
        const response = await fetch("/v1/conditions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ buy, conditions: sequence }),
        });
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        next = body.fills;
        const delta =
          (+next[next.length - 1].priceAfter /
            +fills[fills.length - 1].priceAfter -
            1) *
          100;
        say(
          descriptions[key] +
            ". Market cap " +
            (delta >= 0 ? "rose " : "fell ") +
            percent(Math.abs(delta)) +
            " to " +
            compact(+next[next.length - 1].priceAfter * supply) +
            " SOL.",
        );
        add(sequence);
      }
      update(next);
      seek(next.length);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const warning = error && <p role="alert">{error}</p>;
  if (!fills.length)
    return (
      <form
        className="builder"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <small>DEV &nbsp; / &nbsp; LAUNCH SIMULATION</small>
        <h1>How much SOL are you putting in?</h1>
        <div className="number">
          <input
            required
            type="number"
            step=".000000001"
            min=".000000001"
            aria-label="Creator buy in SOL"
            value={buy}
            onChange={(e) => set(e.target.value)}
            disabled={busy}
          />
          SOL
        </div>
        <div className="chips">
          {[2, 5, 10, 25].map((n) => (
            <button
              key={n}
              type="button"
              disabled={busy}
              aria-pressed={+buy === n}
              onClick={() => set(String(n))}
            >
              {n}
            </button>
          ))}
        </div>
        <button className="primary wide" disabled={busy}>
          {busy ? "Creating…" : "Create coin"}
        </button>
        {warning}
      </form>
    );
  const first = fills[0],
    buyer = fills[1];
  return (
    <section className="launch">
      <div className="between">
        <h2>
          Launch rehearsal <small>Simulated · {buy} SOL</small>
        </h2>
        <button
          disabled={busy}
          onClick={() => {
            update([]);
            add([]);
            play(false);
            fail("");
          }}
        >
          Start over
        </button>
      </div>
      <p>
        Opening cap after your buy was{" "}
        <b>{compact(+first.priceAfter * supply)} SOL</b>. You held{" "}
        <b>{percent((+first.amountOut / supply) * 100)}</b> of supply. The first
        ordinary buyer paid{" "}
        <b>{(+buyer.amountIn / +buyer.amountOut).toPrecision(4)} SOL</b> per
        token.
      </p>
      <div className="between">
        <b>Market cap · {compact(bars[bars.length - 1].close * supply)} SOL</b>
        <div className="row">
          <small>
            Fill {cursor}/{fills.length} ·{" "}
            {fills[cursor - 1].actorGroupId === "dev-bag" ? "Creator" : "Crowd"}{" "}
            {fills[cursor - 1].side}
          </small>
          <button
            onClick={() => {
              if (cursor === fills.length) seek(1);
              play(!playing);
            }}
          >
            {playing ? "Pause" : "Play"}
          </button>
          <button
            disabled={cursor === fills.length}
            onClick={() => {
              play(false);
              seek(cursor + 1);
            }}
          >
            Step
          </button>
          <button
            onClick={() => {
              play(false);
              seek(1);
            }}
          >
            Reset
          </button>
        </div>
      </div>
      <MarketChart bars={bars} multiplier={supply} launch />
      <p className="outcome">{summary}</p>
      <h3>Add a condition</h3>
      <div className="chips">
        {(Object.keys(labels) as Key[]).map((k) => (
          <button
            key={k}
            disabled={busy || conditions.includes(k)}
            onClick={() => run(k)}
          >
            {conditions.includes(k) ? conditions.indexOf(k) + 1 + ". " : "+ "}
            {labels[k]}
          </button>
        ))}
      </div>
      {warning}
    </section>
  );
}
