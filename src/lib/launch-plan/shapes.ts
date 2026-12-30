import type { CustomFlowShape, FlowConfig, FlowShape } from "./types";
import { DEFAULT_FLOW_SHAPE, DEFAULT_SEED } from "./types";

export interface ShapePreset {
  shape: FlowShape;
  label: string;
  summary: string;
  horizonSeconds: number;
  targetFills: number;
  buyProbability: number;
  sizeScale: "small" | "medium" | "large";
  walletCount: number;
}

export const SHAPE_PRESETS: Record<Exclude<FlowShape, "custom">, ShapePreset> = {
  "healthy-buy-wave": {
    shape: "healthy-buy-wave",
    label: "Healthy buy wave",
    summary:
      "Labeled crowd buys arrive in a steady wave. Bond is possible and not guaranteed.",
    horizonSeconds: 720,
    targetFills: 180,
    buyProbability: 0.78,
    sizeScale: "medium",
    walletCount: 10,
  },
  "slow-grind": {
    shape: "slow-grind",
    label: "Slow grind",
    summary:
      "Many smaller mixed fills over a longer window. Market-cap rungs have time to fire.",
    horizonSeconds: 1800,
    targetFills: 210,
    buyProbability: 0.66,
    sizeScale: "small",
    walletCount: 12,
  },
  "near-instant-bond": {
    shape: "near-instant-bond",
    label: "Near-instant bond",
    summary:
      "A short, buy-heavy labeled tape sized so quote reserve can reach the threshold quickly.",
    horizonSeconds: 90,
    targetFills: 120,
    buyProbability: 0.9,
    sizeScale: "large",
    walletCount: 8,
  },
  "spike-and-fade": {
    shape: "spike-and-fade",
    label: "Spike and fade",
    summary:
      "An early buy cluster, then a sell-heavy fade. Crowd sells need prior crowd inventory.",
    horizonSeconds: 600,
    targetFills: 200,
    buyProbability: 0.55,
    sizeScale: "medium",
    walletCount: 10,
  },
  "second-leg": {
    shape: "second-leg",
    label: "Second leg",
    summary:
      "A first climb, a dip, then a later buy cluster. Many seeds do not print a second high.",
    horizonSeconds: 900,
    targetFills: 220,
    buyProbability: 0.62,
    sizeScale: "medium",
    walletCount: 10,
  },
  "dead-launch": {
    shape: "dead-launch",
    label: "Dead launch",
    summary:
      "Little or no later crowd flow. A plan that needs outside demand should fail visibly.",
    horizonSeconds: 600,
    targetFills: 0,
    buyProbability: 0.5,
    sizeScale: "small",
    walletCount: 4,
  },
  "early-wallets-trim": {
    shape: "early-wallets-trim",
    label: "Early wallets trim",
    summary:
      "Early labeled wallets buy, then sell part of those bags while later crowd flow continues.",
    horizonSeconds: 780,
    targetFills: 190,
    buyProbability: 0.7,
    sizeScale: "medium",
    walletCount: 8,
  },
};

export function resolveFlowConfig(flow?: Partial<FlowConfig> & { shape?: FlowShape }): FlowConfig {
  const shape = flow?.shape ?? DEFAULT_FLOW_SHAPE;
  const seed = flow?.seed ?? DEFAULT_SEED;
  if (shape === "custom") {
    const custom = normalizeCustom(flow?.custom);
    return {
      shape,
      seed,
      horizonSeconds: flow?.horizonSeconds ?? custom.durationSeconds,
      custom,
      maxBackgroundWallets: flow?.maxBackgroundWallets ?? 10,
    };
  }
  const preset = SHAPE_PRESETS[shape];
  return {
    shape,
    seed,
    horizonSeconds: flow?.horizonSeconds ?? preset.horizonSeconds,
    maxBackgroundWallets: flow?.maxBackgroundWallets ?? preset.walletCount,
  };
}

export function shapePreset(config: FlowConfig): ShapePreset {
  if (config.shape !== "custom") {
    return {
      ...SHAPE_PRESETS[config.shape],
      horizonSeconds: config.horizonSeconds ?? SHAPE_PRESETS[config.shape].horizonSeconds,
      walletCount: config.maxBackgroundWallets ?? SHAPE_PRESETS[config.shape].walletCount,
    };
  }
  const custom = normalizeCustom(config.custom);
  const intensity = custom.intensity;
  const targetFills = Math.round(100 + intensity * 200);
  return {
    shape: "custom",
    label: "Custom",
    summary: "Caller-set intensity, buy/sell mix, and duration.",
    horizonSeconds: config.horizonSeconds ?? custom.durationSeconds,
    targetFills: clamp(targetFills, 100, 300),
    buyProbability: custom.buyProbability,
    sizeScale: intensity >= 0.7 ? "large" : intensity <= 0.3 ? "small" : "medium",
    walletCount: config.maxBackgroundWallets ?? 10,
  };
}

function normalizeCustom(custom?: CustomFlowShape): CustomFlowShape {
  const intensity = clamp(custom?.intensity ?? 0.5, 0, 1);
  const buyProbability = clamp(custom?.buyProbability ?? 0.65, 0, 1);
  const durationSeconds = Math.max(30, Math.round(custom?.durationSeconds ?? 720));
  return { intensity, buyProbability, durationSeconds };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
