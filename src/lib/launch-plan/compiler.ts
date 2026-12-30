import type { ScenarioStep } from "@/lib/drydock/contract";
import type { LaunchPlan, PlanRung, PlanTrigger } from "./types";
import { CREATOR_GROUP_ID } from "./types";

export interface CompiledClip {
  clipId: string;
  rungId: string;
  label: string;
  side: PlanRung["side"];
  trigger: PlanTrigger;
  size: PlanRung["size"];
  sliceIndex: number;
  sliceCount: number;
  intervalSeconds: number;
}

export function compilePlan(plan: LaunchPlan | undefined): CompiledClip[] {
  if (!plan) return [];
  const clips: CompiledClip[] = [];
  for (const rung of plan.rungs) {
    const count = Math.max(1, Math.floor(rung.slice?.count ?? 1));
    const intervalSeconds = Math.max(0, rung.slice?.intervalSeconds ?? 0);
    for (let i = 0; i < count; i += 1) {
      clips.push({
        clipId: count === 1 ? rung.id : `${rung.id}#${i + 1}`,
        rungId: rung.id,
        label: count === 1 ? rung.label : `${rung.label} (${i + 1}/${count})`,
        side: rung.side,
        trigger: sliceTrigger(rung.trigger, i, intervalSeconds),
        size: sliceSize(rung.size, count),
        sliceIndex: i,
        sliceCount: count,
        intervalSeconds,
      });
    }
  }
  return clips;
}

export function compilePlanToSteps(plan: LaunchPlan | undefined): ScenarioStep[] {
  return compilePlan(plan).map((clip) => ({
    id: clip.clipId,
    label: clip.label,
    trigger: toScenarioTrigger(clip.trigger),
    action: {
      type: "trade",
      actorGroupId: CREATOR_GROUP_ID,
      side: clip.side,
      ...(clip.size.kind === "quote" ? { amountQuote: clip.size.amount } : {}),
      ...(clip.size.kind === "base" ? { amountBase: clip.size.amount } : {}),
      ...(clip.size.kind === "bag-share-bps" ? { supplyShareBps: clip.size.bps } : {}),
    },
  }));
}

export function planHash(
  plan: LaunchPlan | undefined,
  seed: number,
  shape: string,
  scenario?: unknown,
): string {
  const payload = JSON.stringify({
    seed,
    shape,
    scenario: scenario ?? {},
    name: plan?.name ?? "",
    rungs: plan?.rungs ?? [],
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function sliceTrigger(
  trigger: PlanTrigger,
  index: number,
  intervalSeconds: number,
): PlanTrigger {
  if (index === 0) return trigger;
  if (trigger.type === "launch") {
    return { type: "elapsed-seconds", seconds: index * intervalSeconds };
  }
  if (trigger.type === "elapsed-seconds") {
    return {
      type: "elapsed-seconds",
      seconds: trigger.seconds + index * intervalSeconds,
    };
  }
  return trigger;
}

function sliceSize(size: PlanRung["size"], count: number): PlanRung["size"] {
  if (count <= 1) return size;
  if (size.kind === "bag-share-bps") {
    return { kind: "bag-share-bps", bps: Math.max(1, Math.floor(size.bps / count)) };
  }
  if (size.kind === "quote") {
    return { kind: "quote", amount: divideDecimal(size.amount, count) };
  }
  return { kind: "base", amount: divideDecimal(size.amount, count) };
}

function divideDecimal(amount: string, count: number): string {
  const value = Number(amount) / count;
  if (!Number.isFinite(value)) return amount;
  return trimDecimal(value);
}

function trimDecimal(value: number): string {
  return value.toFixed(9).replace(/\.?0+$/, "");
}

function toScenarioTrigger(trigger: PlanTrigger): ScenarioStep["trigger"] {
  if (trigger.type === "launch" || trigger.type === "at-bond") {
    return { type: "immediate" };
  }
  return trigger;
}
