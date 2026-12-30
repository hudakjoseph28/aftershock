import type { Bar } from "./chartData";
import type {
  FlowShape,
  LaunchPlan,
  LaunchPlanResult,
  CustomFlowShape,
} from "./launch-plan/types";
export const styles: Record<FlowShape, string> = {
  "healthy-buy-wave": "Healthy buy wave",
  "near-instant-bond": "Near-instant bond",
  "early-wallets-trim": "Early wallets trim",
  "spike-and-fade": "Spike and fade",
  "second-leg": "Second leg",
  "slow-grind": "Slow grind",
  "dead-launch": "Dead launch",
  custom: "Custom",
};
export const compare: FlowShape[] = [
  "healthy-buy-wave",
  "near-instant-bond",
  "spike-and-fade",
  "dead-launch",
];
export const locks = ["Off", "60s", "5m", "Until bond"] as const;
export type Lock = (typeof locks)[number];
export type Draft = {
  shape: FlowShape;
  seed: number;
  custom: CustomFlowShape;
  lock: Lock;
  starter: string;
  plan?: LaunchPlan;
};
export const initialDraft: Draft = {
  shape: "healthy-buy-wave",
  seed: 42,
  custom: { intensity: 0.5, buyProbability: 0.65, durationSeconds: 720 },
  lock: "Off",
  starter: "market-cap-ladder",
};
export type Rehearsal = {
  result: LaunchPlanResult;
  starters: LaunchPlan[];
  plan: LaunchPlan;
  blocked: string[];
  comparison: {
    shape: FlowShape;
    bond: number | null;
    cap: string;
    proceeds: string;
    pnl: string;
    blocked: number;
  }[];
};

export const intervalFor = (result: LaunchPlanResult) =>
  Math.max(1, Math.round((result.candles.at(-1)!.t - result.chart[0].t) / 110));
// Replay only includes fills at or before the cursor, even inside an unfinished bar.
export function launchBars(result: LaunchPlanResult, cursor: number): Bar[] {
  const bars: Bar[] = [];
  const start = result.chart[0].t;
  const interval = intervalFor(result);
  for (const f of result.fills.slice(0, cursor)) {
    const t = start + Math.floor(f.tSeconds / interval) * interval;
    let bar = bars.at(-1);
    const open = +f.priceBefore,
      close = +f.priceAfter;
    if (!bar || bar.t !== t) {
      bar = { t, open, high: open, low: open, close, volume: 0 };
      bars.push(bar);
    }
    bar.close = close;
    bar.high = Math.max(bar.high, open, close);
    bar.low = Math.min(bar.low, open, close);
    bar.volume += Number(f.side === "buy" ? f.amountIn : f.amountOut);
    bar.elapsed = f.tSeconds;
    if (
      f.actor === "creator" ||
      !bar.fill ||
      bar.fill.actorGroupId !== "dev-bag"
    )
      bar.fill = f;
  }
  return bars;
}
