import type { LaunchConfig } from "@/lib/drydock/contract";
import { formatUiAmount, parseUiAmount } from "@/lib/drydock/amounts";
import { mulberry32 } from "./prng";
import type { BackgroundIntent, LaunchPlan, ScenarioInputs } from "./types";
import { BACKGROUND_GROUP_PREFIX } from "./types";

export interface NormalizedScenario {
  creatorInitialBuy?: string;
  snipers: number;
  clippers: number;
  bondDip: number;
  timeSlicedSells: { count: number; intervalSeconds: number; bagShareBps: number } | null;
  buyWave: number;
}

const SNIPER_PREFIX = "sniper";
const CLIPPER_PREFIX = "clipper";
const DIP_PREFIX = "dip";
const WAVE_PREFIX = "wave";

export function quoteThresholdUi(launch: LaunchConfig): number {
  return Number(
    formatUiAmount(BigInt(launch.migrationQuoteThreshold), launch.quoteDecimals),
  );
}

export function formatQuoteUi(amount: number, decimals: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "0";
  const fixed = amount.toFixed(Math.min(Math.max(decimals, 0), 9));
  return formatUiAmount(parseUiAmount(fixed, decimals), decimals);
}

export function normalizeScenario(input?: ScenarioInputs): NormalizedScenario {
  const clippers = Math.max(countOf(input?.clippers, 3), countOf(input?.earlySellers, 3));
  return {
    creatorInitialBuy: positiveAmount(input?.creatorInitialBuy),
    snipers: countOf(input?.snipers, 3),
    clippers,
    bondDip: countOf(input?.bondDip, 4),
    timeSlicedSells: normalizeTimeSlicedSells(input?.timeSlicedSells),
    buyWave: countOf(input?.buyWave, 24),
  };
}

export function scenarioIsActive(scenario: NormalizedScenario): boolean {
  return Boolean(
    scenario.creatorInitialBuy ||
      scenario.snipers ||
      scenario.clippers ||
      scenario.bondDip ||
      scenario.timeSlicedSells ||
      scenario.buyWave,
  );
}

export function publicScenario(scenario: NormalizedScenario): ScenarioInputs {
  const out: ScenarioInputs = {};
  if (scenario.creatorInitialBuy) out.creatorInitialBuy = scenario.creatorInitialBuy;
  if (scenario.snipers) out.snipers = scenario.snipers;
  if (scenario.clippers) out.clippers = scenario.clippers;
  if (scenario.bondDip) out.bondDip = scenario.bondDip;
  if (scenario.timeSlicedSells) out.timeSlicedSells = scenario.timeSlicedSells;
  if (scenario.buyWave) out.buyWave = scenario.buyWave;
  return out;
}

export function applyScenarioToPlan(
  plan: LaunchPlan | undefined,
  launch: LaunchConfig,
  scenario: NormalizedScenario,
): LaunchPlan | undefined {
  if (!scenario.creatorInitialBuy && !scenario.timeSlicedSells) return plan;
  const base: LaunchPlan = plan
    ? { ...plan, rungs: plan.rungs.map((rung) => ({ ...rung })) }
    : {
        id: "scenario-plan",
        name: "Scenario plan",
        summary: "Disclosed creator rungs from scenario inputs.",
        rungs: [],
      };

  if (scenario.creatorInitialBuy) {
    const existing = base.rungs.find(
      (rung) => rung.side === "buy" && rung.trigger.type === "launch",
    );
    if (existing) {
      existing.size = { kind: "quote", amount: scenario.creatorInitialBuy };
    } else {
      base.rungs.unshift({
        id: "scenario-first-buy",
        label: "Buy at launch",
        side: "buy",
        trigger: { type: "launch" },
        size: { kind: "quote", amount: scenario.creatorInitialBuy },
      });
    }
  }

  if (scenario.timeSlicedSells) {
    const alreadySliced = base.rungs.some((rung) => rung.side === "sell" && rung.slice);
    if (!alreadySliced) {
      const slice = scenario.timeSlicedSells;
      base.rungs.push({
        id: "scenario-time-slice-sell",
        label: "Sell the bag in labeled time slices",
        side: "sell",
        trigger: { type: "elapsed-seconds", seconds: 120 },
        size: { kind: "bag-share-bps", bps: slice.bagShareBps },
        slice: { count: slice.count, intervalSeconds: slice.intervalSeconds },
      });
    }
  }

  return base;
}

export function overlayScenarioTape(
  launch: LaunchConfig,
  intents: BackgroundIntent[],
  scenario: NormalizedScenario,
  seed: number,
  horizonSeconds: number,
): BackgroundIntent[] {
  if (
    !scenario.snipers &&
    !scenario.clippers &&
    !scenario.bondDip &&
    !scenario.buyWave
  ) {
    return intents;
  }

  const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const threshold = Math.max(quoteThresholdUi(launch), 0.01);
  const extra: BackgroundIntent[] = [];
  const horizon = Math.max(1, horizonSeconds);

  for (let i = 0; i < scenario.snipers; i += 1) {
    const size = formatQuoteUi(threshold * (0.012 + rand() * 0.01), launch.quoteDecimals);
    extra.push({
      id: `${SNIPER_PREFIX}-${i + 1}`,
      tSeconds: roundTime(0.05 + rand() * Math.min(2.5, horizon * 0.04)),
      actorGroupId: `${SNIPER_PREFIX}-${i}`,
      side: "buy",
      amountQuote: size,
      source: "generated",
    });
  }

  for (let i = 0; i < scenario.clippers; i += 1) {
    const size = formatQuoteUi(threshold * (0.01 + rand() * 0.008), launch.quoteDecimals);
    extra.push({
      id: `${CLIPPER_PREFIX}-buy-${i + 1}`,
      tSeconds: roundTime(0.4 + rand() * Math.min(8, horizon * 0.08)),
      actorGroupId: `${CLIPPER_PREFIX}-${i}`,
      side: "buy",
      amountQuote: size,
      source: "generated",
    });
    extra.push({
      id: `${CLIPPER_PREFIX}-sell-${i + 1}`,
      tSeconds: roundTime(Math.min(horizon, 18 + rand() * Math.min(40, horizon * 0.2))),
      actorGroupId: `${CLIPPER_PREFIX}-${i}`,
      side: "sell",
      source: "generated",
    });
  }

  const buyWallets = [
    ...new Set(
      intents
        .filter((intent) => intent.side === "buy")
        .map((intent) => intent.actorGroupId),
    ),
  ];
  for (let i = 0; i < scenario.bondDip; i += 1) {
    const wallet =
      buyWallets.length > 0
        ? buyWallets[Math.floor(rand() * buyWallets.length)]
        : `${BACKGROUND_GROUP_PREFIX}-0`;
    extra.push({
      id: `${DIP_PREFIX}-${i + 1}`,
      tSeconds: roundTime(horizon * (0.48 + rand() * 0.18)),
      actorGroupId: wallet,
      side: "sell",
      source: "generated",
    });
  }

  for (let i = 0; i < scenario.buyWave; i += 1) {
    const size = formatQuoteUi(threshold * (0.006 + rand() * 0.01), launch.quoteDecimals);
    extra.push({
      id: `${WAVE_PREFIX}-${i + 1}`,
      tSeconds: roundTime(horizon * (0.08 + rand() * 0.7)),
      actorGroupId: `${WAVE_PREFIX}-${i % 6}`,
      side: "buy",
      amountQuote: size,
      source: "generated",
    });
  }

  return [...intents, ...extra].sort(
    (a, b) => a.tSeconds - b.tSeconds || a.id.localeCompare(b.id),
  );
}

export function nearInstantBuyBudget(launch: LaunchConfig): number {
  const threshold = Math.max(quoteThresholdUi(launch), 0.01);
  const startFee = clamp(launch.feeSchedule.startingFeeBps / 10_000, 0, 0.9);
  const endFee = clamp(launch.feeSchedule.endingFeeBps / 10_000, 0, 0.9);
  const fee = startFee * 0.75 + endFee * 0.25;
  const keep = Math.max(0.16, 1 - fee);
  return (threshold / keep) * 1.28;
}

function normalizeTimeSlicedSells(
  value: ScenarioInputs["timeSlicedSells"],
): NormalizedScenario["timeSlicedSells"] {
  if (!value) return null;
  if (value === true) {
    return { count: 4, intervalSeconds: 60, bagShareBps: 2500 };
  }
  if (typeof value === "number") {
    const count = clampInt(value, 1, 20);
    return count > 0 ? { count, intervalSeconds: 60, bagShareBps: 2500 } : null;
  }
  const count = clampInt(value.count ?? 4, 1, 20);
  const intervalSeconds = clampInt(value.intervalSeconds ?? 60, 1, 3600);
  const bagShareBps = clampInt(value.bagShareBps ?? 2500, 1, 10_000);
  return { count, intervalSeconds, bagShareBps };
}

function countOf(value: boolean | number | undefined, fallback: number): number {
  if (value === true) return fallback;
  if (typeof value === "number" && Number.isFinite(value)) {
    return clampInt(value, 0, 24);
  }
  return 0;
}

function positiveAmount(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!/^\d{1,40}(\.\d{1,24})?$/.test(value) || Number(value) <= 0) return undefined;
  return value;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}
