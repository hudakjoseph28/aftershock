import type { LaunchPlanResult, PlanRung } from "@/lib/launch-plan/types";

import { rungLabel } from "@/lib/launchFormat";
import type { RefObject } from "react";

export type Ladder = {
  result: LaunchPlanResult;
  cursor: number;
  rungs: PlanRung[];
  place?: (cap: number) => void;
  retime: (id: string, n: number) => void;
  move: (id: string, cap: number) => void;
};
export type Axis = {
  timeAt: (x: number) => number;
  xAt: (n: number) => number;
  fromY: (y: number) => number;
};
export function LadderLines({
  ladder,
  axis,
  unit,
  fx,
}: {
  ladder: Ladder;
  axis: RefObject<Axis | null>;
  unit: string;
  fx: number;
}) {
  const label = (cap: number) => rungLabel(cap, unit, fx);
  return ladder.rungs.map(({ id, side, trigger }, i) => {
    if (!("marketCapQuote" in trigger)) {
      const bond = ladder.result.timeToBondSeconds;
      const seconds =
        trigger.type === "launch"
          ? 0
          : trigger.type === "elapsed-seconds"
            ? trigger.seconds
            : bond;
      if (seconds === null) return null;
      const horizon =
        ladder.result.candles.at(-1)!.t - ladder.result.chart[0].t;
      const caption = (n: number) =>
        n === 0 ? "Launch" : n === bond ? "Bond" : n + "s";
      return (
        <button
          key={id}
          className={"timeLine " + side}
          role="slider"
          aria-label={side + " rung " + (i + 1) + " time"}
          aria-valuemin={0}
          aria-valuemax={Math.max(seconds, horizon)}
          aria-valuenow={seconds}
          data-seconds={seconds}
          onKeyDown={(e) => {
            if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              ladder.retime(
                id,
                Math.max(
                  0,
                  Math.min(
                    horizon,
                    Math.round(seconds) + (e.key === "ArrowLeft" ? -1 : 1),
                  ),
                ),
              );
            }
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            const el = e.currentTarget;
            if (!axis.current || !el.hasPointerCapture(e.pointerId)) return;
            const n = axis.current.timeAt(
              e.clientX - el.parentElement!.getBoundingClientRect().left,
            );
            el.dataset.seconds = String(n);
            el.querySelector("b")!.textContent = caption(n);
            el.style.left = axis.current.xAt(n) + "px";
          }}
          onPointerUp={(e) =>
            ladder.retime(id, Number(e.currentTarget.dataset.seconds))
          }
        >
          ↔ {i + 1} · <b>{caption(seconds)}</b>
        </button>
      );
    }
    const level = +trigger.marketCapQuote;
    const commit = (n: number) => ladder.move(id, Math.max(0.000000001, n));
    return (
      <button
        key={id}
        className={"priceHandle rungLine " + (side === "buy" ? "gain" : "loss")}
        data-cap={level}
        role="slider"
        aria-label={side + " rung " + (i + 1) + " market cap in " + unit}
        aria-valuetext={label(level)}
        aria-valuenow={level * fx}
        aria-valuemax={level * fx * 100}
        aria-valuemin={0}
        aria-orientation="vertical"
        onKeyDown={(e) => {
          if (["ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            commit(level * (e.key === "ArrowUp" ? 1.02 : 0.98));
          }
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const el = e.currentTarget;
          if (!el.hasPointerCapture(e.pointerId) || !axis.current) return;
          const y = e.clientY - el.parentElement!.getBoundingClientRect().top;
          const cap = axis.current.fromY(y);
          if (cap > 0 && y > 0 && y < el.parentElement!.clientHeight - 27) {
            el.style.top = y + "px";
            el.dataset.cap = String(cap);
            el.querySelector("b")!.textContent = label(cap);
          }
        }}
        onPointerCancel={(e) => {
          e.currentTarget.dataset.cap = String(level);
          commit(level);
        }}
        onPointerUp={(e) => commit(Number(e.currentTarget.dataset.cap))}
      >
        <span>
          ⠿ {i + 1} · {side === "buy" ? "Buy" : "Sell"}{" "}
          {trigger.type.endsWith("above") ? "≥" : "≤"} <b>{label(level)}</b>
        </span>
      </button>
    );
  });
}
