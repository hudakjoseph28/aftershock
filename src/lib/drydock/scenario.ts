import type {
  BackgroundFlowAssumption,
  Fill,
  Scenario,
  ScenarioStep,
  ScenarioTrigger,
  SimulationResult,
} from "./contract";
import { MAX_SCENARIO_STEPS } from "./ids";
import { engineMeta } from "./result";
import {
  advanceClock,
  chartPoint,
  cloneSession,
  currentMarketCap,
  currentPrice,
  executeOffChart,
  executeTrade,
  toPoolState,
  type SimSession,
} from "./session";

function triggerReady(
  session: SimSession,
  trigger: ScenarioTrigger,
  completed: Set<string>,
  clockStart: number,
): boolean {
  switch (trigger.type) {
    case "immediate":
      return true;
    case "after-step":
      return completed.has(trigger.stepId);
    case "price-at-or-below":
      return Number(currentPrice(session)) <= Number(trigger.price);
    case "price-at-or-above":
      return Number(currentPrice(session)) >= Number(trigger.price);
    case "market-cap-at-or-below":
      return Number(currentMarketCap(session)) <= Number(trigger.marketCapQuote);
    case "market-cap-at-or-above":
      return Number(currentMarketCap(session)) >= Number(trigger.marketCapQuote);
    case "elapsed-seconds":
      return session.clockUnix - clockStart >= trigger.seconds;
    case "supply-share-sold": {
      const sold = session.soldByGroup[trigger.groupId] ?? BigInt(0);
      const share =
        session.totalSupplyAtoms === BigInt(0)
          ? 0
          : Number((sold * BigInt(10_000)) / session.totalSupplyAtoms);
      return share >= trigger.shareBps;
    }
    default:
      return false;
  }
}

function nextTimeJump(
  session: SimSession,
  pending: ScenarioStep[],
  clockStart: number,
): number | null {
  let jump: number | null = null;
  for (const step of pending) {
    if (step.trigger.type === "elapsed-seconds") {
      const target = clockStart + step.trigger.seconds;
      const delta = target - session.clockUnix;
      if (delta > 0 && (jump === null || delta < jump)) jump = delta;
    }
  }
  return jump;
}

export function runScenarioOnSession(
  start: SimSession,
  scenario: Scenario,
): SimulationResult {
  return runScenarioSession(start, scenario).result;
}

export function runScenarioSession(
  start: SimSession,
  scenario: Scenario,
): { result: SimulationResult; session: SimSession } {
  if (scenario.steps.length > MAX_SCENARIO_STEPS) {
    throw Object.assign(new Error("scenario exceeds the step limit"), {
      code: "step-limit",
    });
  }
  const session = cloneSession(start);
  const clockStart = session.clockUnix;
  const chart = [chartPoint(session)];
  const fills: Fill[] = [];
  const skippedSteps: Array<{ stepId: string; reason: string }> = [];
  const completed = new Set<string>();
  const pending = [...scenario.steps];
  let guard = 0;
  let backgroundFills = 0;
  const flow = scenario.backgroundFlow;
  const flowLabel = flow?.label?.trim() || "Assumed background flow";

  while (pending.length > 0 && guard < MAX_SCENARIO_STEPS * 4) {
    guard += 1;
    const index = pending.findIndex((step) =>
      triggerReady(session, step.trigger, completed, clockStart),
    );
    if (index === -1) {
      const jump = nextTimeJump(session, pending, clockStart);
      if (jump !== null) {
        advanceClock(session, jump);
        chart.push(chartPoint(session));
        continue;
      }
      for (const step of pending) {
        skippedSteps.push({
          stepId: step.id,
          reason: "trigger not met",
        });
      }
      break;
    }
    const step = pending.splice(index, 1)[0];
    try {
      if (step.action.type === "wait") {
        advanceClock(session, step.action.seconds);
        completed.add(step.id);
        chart.push(chartPoint(session));
        continue;
      }
      if (step.action.type === "off-chart-sale") {
        const fill = executeOffChart(
          session,
          step.action.sellerGroupId,
          step.action.buyerGroupId,
          step.action.tokenAmount,
          step.action.quoteAmount,
        );
        fill.stepId = step.id;
        fills.push(fill);
        completed.add(step.id);
        chart.push(chartPoint(session));
        continue;
      }
      const fill = executeTrade(
        session,
        step.action.actorGroupId,
        step.action.side,
        step.action.amountQuote,
        step.action.amountBase,
        step.action.supplyShareBps,
      );
      fill.stepId = step.id;
      fills.push(fill);
      completed.add(step.id);
      chart.push(chartPoint(session));
      if (
        flow &&
        step.action.type === "trade" &&
        step.action.side === "sell" &&
        pending.some(
          (next) => next.action.type === "trade" && next.action.side === "sell",
        )
      ) {
        backgroundFills += applyBackgroundFlow(
          session,
          flow,
          flowLabel,
          step.action.actorGroupId,
          fills,
          chart,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      skippedSteps.push({ stepId: step.id, reason: message });
      completed.add(step.id);
    }
  }

  return {
    result: {
      engine: engineMeta(session.approximateDynamicFee),
      mode: scenario.mode,
      chart,
      fills,
      holderGroupsAfter: session.holders,
      poolAfter: toPoolState(session),
      skippedSteps,
      ...(flow
        ? {
            backgroundFlow: {
              label: flowLabel,
              assumption: true as const,
              appliedFills: backgroundFills,
            },
          }
        : {}),
    },
    session,
  };
}

function applyBackgroundFlow(
  session: SimSession,
  flow: BackgroundFlowAssumption,
  label: string,
  sellerGroupId: string,
  fills: Fill[],
  chart: Array<ReturnType<typeof chartPoint>>,
): number {
  let applied = 0;
  if (flow.buyQuote && Number(flow.buyQuote) > 0) {
    try {
      const fill = executeTrade(
        session,
        "background-flow",
        "buy",
        flow.buyQuote,
      );
      fill.stepId = "background-flow";
      fill.note = `${label}: assumed buy of ${flow.buyQuote} quote between sells.`;
      fills.push(fill);
      chart.push(chartPoint(session));
      applied += 1;
    } catch {
      // The assumption is skipped when the pool cannot take the buy.
    }
  }
  if (flow.sellBase && Number(flow.sellBase) > 0) {
    const other = session.holders
      .filter(
        (group) =>
          !group.isPoolInventory &&
          group.id !== sellerGroupId &&
          group.id !== "background-flow" &&
          Number(group.tokenAmount) > 0,
      )
      .sort((a, b) => Number(b.tokenAmount) - Number(a.tokenAmount))[0];
    if (other) {
      try {
        const fill = executeTrade(
          session,
          other.id,
          "sell",
          undefined,
          flow.sellBase,
        );
        fill.stepId = "background-flow";
        fill.note = `${label}: assumed sell of ${flow.sellBase} tokens by ${other.label} between sells.`;
        fills.push(fill);
        chart.push(chartPoint(session));
        applied += 1;
      } catch {
        // The assumption is skipped when that holder cannot sell.
      }
    }
  }
  return applied;
}
