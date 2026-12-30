import type { LaunchConfig } from "@/lib/drydock/contract";
import { exponentialGap, mulberry32, pickWeightedIndex } from "./prng";
import { resolveFlowConfig, shapePreset } from "./shapes";
import {
  formatQuoteUi,
  nearInstantBuyBudget,
  normalizeScenario,
  overlayScenarioTape,
  quoteThresholdUi,
} from "./scenario";
import type { BackgroundIntent, FlowConfig, ScenarioInputs } from "./types";
import { BACKGROUND_GROUP_PREFIX } from "./types";

export interface GeneratedTape {
  config: FlowConfig;
  intents: BackgroundIntent[];
}

/**
 * Open-loop background tape. Draws happen before any creator fill.
 * Changing the plan does not reshuffle this tape.
 *
 * Per event the PRNG is called in this order:
 * arrival, side, size, wallet, jitter.
 */
export function generateBackgroundTape(
  launch: LaunchConfig,
  flow?: Partial<FlowConfig> & { shape?: FlowConfig["shape"] },
  scenario?: ScenarioInputs,
): GeneratedTape {
  const config = resolveFlowConfig(flow);
  const preset = shapePreset(config);
  const rand = mulberry32(config.seed);
  const horizon = Math.max(1, preset.horizonSeconds);
  const thresholdUi = quoteThresholdUi(launch);
  const menu = sizeMenu(thresholdUi, preset.sizeScale, launch.quoteDecimals);
  const overlays = normalizeScenario(scenario);
  const walletCount = Math.max(1, preset.walletCount);

  if (preset.targetFills <= 0) {
    return {
      config,
      intents: overlayScenarioTape(launch, [], overlays, config.seed, horizon),
    };
  }

  const arrivals = drawArrivals(rand, preset.targetFills, horizon, config.shape);
  const intents: BackgroundIntent[] = [];
  const inventory = new Array<number>(walletCount).fill(0);

  for (let i = 0; i < arrivals.length; i += 1) {
    // Pinned call order: arrival already drawn; then side, size, wallet, jitter.
    const sideRoll = rand();
    const sizeIndex = pickWeightedIndex(rand, menu.weights);
    const walletIndex = Math.floor(rand() * walletCount);
    const jitter = (rand() - 0.5) * Math.min(1.5, horizon / Math.max(arrivals.length, 1));

    const tSeconds = clamp(arrivals[i] + jitter, 0, horizon);
    const phaseBuyProbability = buyProbabilityFor(
      config.shape,
      preset.buyProbability,
      tSeconds,
      horizon,
      i,
      arrivals.length,
    );
    let side: "buy" | "sell" = sideRoll < phaseBuyProbability ? "buy" : "sell";
    const size = menu.amounts[sizeIndex];

    if (config.shape === "early-wallets-trim") {
      side = earlyTrimSide(i, arrivals.length, walletIndex, side);
    }
    // Keep the climb buy-heavy until the curve has had time to bond.
    if (config.shape === "near-instant-bond" && tSeconds < horizon * 0.8) {
      side = "buy";
    }

    if (side === "sell" && inventory[walletIndex] <= 0) {
      side = "buy";
    }

    if (side === "buy") {
      inventory[walletIndex] += Number(size);
    } else {
      inventory[walletIndex] = Math.max(0, inventory[walletIndex] - Number(size));
    }

    intents.push({
      id: `crowd-${i + 1}`,
      tSeconds: roundTime(tSeconds),
      actorGroupId: `${BACKGROUND_GROUP_PREFIX}-${walletIndex}`,
      side,
      amountQuote: side === "buy" ? size : undefined,
      amountBase: undefined,
      source: "generated",
    });
  }

  if (config.shape === "near-instant-bond") {
    scaleNearInstantBuys(intents, launch, nearInstantBuyBudget(launch));
  }

  intents.sort((a, b) => a.tSeconds - b.tSeconds || a.id.localeCompare(b.id));
  return {
    config,
    intents: overlayScenarioTape(launch, intents, overlays, config.seed, horizon),
  };
}

function scaleNearInstantBuys(
  intents: BackgroundIntent[],
  launch: LaunchConfig,
  budget: number,
): void {
  const buySum = intents.reduce(
    (sum, intent) => sum + (intent.side === "buy" ? Number(intent.amountQuote ?? 0) : 0),
    0,
  );
  if (!(buySum > 0) || buySum >= budget) return;
  const factor = budget / buySum;
  for (const intent of intents) {
    if (intent.side !== "buy" || !intent.amountQuote) continue;
    intent.amountQuote = formatQuoteUi(
      Number(intent.amountQuote) * factor,
      launch.quoteDecimals,
    );
  }
}

function drawArrivals(
  rand: () => number,
  targetFills: number,
  horizon: number,
  shape: FlowConfig["shape"],
): number[] {
  const times: number[] = [];
  if (shape === "near-instant-bond") {
    const lambda = targetFills / Math.max(horizon * 0.7, 1);
    let t = 0;
    while (times.length < targetFills && t < horizon) {
      t += exponentialGap(rand, lambda);
      if (t <= horizon) times.push(t);
    }
  } else if (shape === "spike-and-fade") {
    const spikeCount = Math.round(targetFills * 0.42);
    const fadeCount = targetFills - spikeCount;
    times.push(...poissonWindow(rand, spikeCount, 0, horizon * 0.28));
    times.push(...poissonWindow(rand, fadeCount, horizon * 0.28, horizon));
  } else if (shape === "second-leg") {
    const first = Math.round(targetFills * 0.4);
    const dip = Math.round(targetFills * 0.28);
    const later = targetFills - first - dip;
    times.push(...poissonWindow(rand, first, 0, horizon * 0.38));
    times.push(...poissonWindow(rand, dip, horizon * 0.38, horizon * 0.62));
    times.push(...poissonWindow(rand, later, horizon * 0.62, horizon));
  } else if (shape === "early-wallets-trim") {
    const early = Math.round(targetFills * 0.35);
    const rest = targetFills - early;
    times.push(...poissonWindow(rand, early, 0, horizon * 0.3));
    times.push(...poissonWindow(rand, rest, horizon * 0.3, horizon));
  } else {
    const lambda = targetFills / horizon;
    let t = 0;
    let guard = 0;
    while (times.length < targetFills && guard < targetFills * 8) {
      guard += 1;
      t += exponentialGap(rand, lambda);
      if (t <= horizon) times.push(t);
      if (t > horizon && times.length < Math.min(100, targetFills)) {
        t = (times.length / targetFills) * horizon;
      }
    }
  }

  while (times.length < Math.min(targetFills, shape === "dead-launch" ? 0 : 100)) {
    times.push(((times.length + 1) / (targetFills + 1)) * horizon);
    rand();
  }
  if (times.length > 300) times.length = 300;
  times.sort((a, b) => a - b);
  return times;
}

function poissonWindow(
  rand: () => number,
  count: number,
  start: number,
  end: number,
): number[] {
  const width = Math.max(0.001, end - start);
  const times: number[] = [];
  const lambda = count / width;
  let t = 0;
  let guard = 0;
  while (times.length < count && guard < count * 10) {
    guard += 1;
    t += exponentialGap(rand, lambda);
    if (t <= width) times.push(start + t);
  }
  while (times.length < count) {
    times.push(start + ((times.length + 1) / (count + 1)) * width);
    rand();
  }
  return times;
}

function buyProbabilityFor(
  shape: FlowConfig["shape"],
  base: number,
  tSeconds: number,
  horizon: number,
  index: number,
  total: number,
): number {
  if (shape === "spike-and-fade") {
    return tSeconds < horizon * 0.28 ? 0.88 : 0.28;
  }
  if (shape === "second-leg") {
    if (tSeconds < horizon * 0.38) return 0.86;
    if (tSeconds < horizon * 0.62) return 0.3;
    // Later cluster: many seeds stay mixed rather than forcing a second high.
    return index > total * 0.7 ? 0.58 : 0.74;
  }
  if (shape === "near-instant-bond") return Math.max(base, 0.9);
  if (shape === "healthy-buy-wave") return base;
  return base;
}

function earlyTrimSide(
  index: number,
  total: number,
  walletIndex: number,
  fallback: "buy" | "sell",
): "buy" | "sell" {
  const earlyWallet = walletIndex < 3;
  if (index < total * 0.3) return "buy";
  if (index < total * 0.55 && earlyWallet) return "sell";
  return fallback;
}

function sizeMenu(
  thresholdUi: number,
  scale: "small" | "medium" | "large",
  quoteDecimals: number,
): { amounts: string[]; weights: number[] } {
  const unit = Math.max(thresholdUi, 0.01);
  const factors =
    scale === "small"
      ? [0.002, 0.004, 0.007, 0.01, 0.016]
      : scale === "large"
        ? [0.008, 0.014, 0.022, 0.035, 0.05]
        : [0.004, 0.008, 0.013, 0.02, 0.032];
  const amounts = factors.map((factor) => formatQuoteUi(unit * factor, quoteDecimals));
  return { amounts, weights: [8, 6, 4, 2, 1] };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}
