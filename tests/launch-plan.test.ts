import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LAUNCH_PRESETS } from "@/lib/drydock/presets";
import {
  DEFAULT_FLOW_SHAPE,
  generateBackgroundTape,
  runLaunchPlan,
  starterPlanById,
  starterPlans,
} from "@/lib/launch-plan/index";
import type { FlowShape } from "@/lib/launch-plan/types";

const launch = LAUNCH_PRESETS[0].config;

const ACTIVE_SHAPES: FlowShape[] = [
  "healthy-buy-wave",
  "slow-grind",
  "near-instant-bond",
  "spike-and-fade",
  "second-leg",
  "early-wallets-trim",
];

describe("launch-plan generator", () => {
  it("defaults to an active shape and replays the same tape for the same seed", () => {
    const first = generateBackgroundTape(launch, { seed: 42 });
    const second = generateBackgroundTape(launch, { seed: 42 });
    assert.equal(first.config.shape, DEFAULT_FLOW_SHAPE);
    assert.equal(first.config.shape, "healthy-buy-wave");
    assert.deepEqual(first.intents, second.intents);
    assert.ok(first.intents.length >= 100 && first.intents.length <= 300);
    assert.equal(
      first.intents.every((intent) => intent.source === "generated"),
      true,
    );
  });

  it("changes the tape when the seed changes", () => {
    const a = generateBackgroundTape(launch, { shape: "slow-grind", seed: 7 });
    const b = generateBackgroundTape(launch, { shape: "slow-grind", seed: 8 });
    assert.notDeepEqual(
      a.intents.map((intent) => [intent.tSeconds, intent.side, intent.amountQuote]),
      b.intents.map((intent) => [intent.tSeconds, intent.side, intent.amountQuote]),
    );
  });

  it("keeps creator rungs off the background tape", () => {
    const tape = generateBackgroundTape(launch, {
      shape: "healthy-buy-wave",
      seed: 42,
    });
    assert.equal(
      tape.intents.some((intent) => intent.actorGroupId === "dev-bag"),
      false,
    );
  });

  it("emits no crowd intents for a dead launch", () => {
    const tape = generateBackgroundTape(launch, { shape: "dead-launch", seed: 42 });
    assert.equal(tape.intents.length, 0);
  });

  it("builds a custom shape from intensity, mix, and duration", () => {
    const tape = generateBackgroundTape(launch, {
      shape: "custom",
      seed: 99,
      custom: { intensity: 0.4, buyProbability: 0.8, durationSeconds: 480 },
    });
    assert.ok(tape.intents.length >= 100 && tape.intents.length <= 300);
    assert.ok(tape.intents.every((intent) => intent.tSeconds <= 480));
  });
});

describe("launch-plan runner", () => {
  it("replays the same path for the same seed, shape, plan, and launch", () => {
    const plan = starterPlanById(launch, "disclosed-first-buy");
    const request = {
      launch,
      plan,
      flow: { shape: "healthy-buy-wave" as const, seed: 42 },
    };
    const first = runLaunchPlan(request);
    const second = runLaunchPlan(request);
    assert.equal(first.fills.length, second.fills.length);
    assert.deepEqual(
      first.fills.map((fill) => [
        fill.stepId,
        fill.actor,
        fill.side,
        fill.amountIn,
        fill.amountOut,
        fill.priceAfter,
      ]),
      second.fills.map((fill) => [
        fill.stepId,
        fill.actor,
        fill.side,
        fill.amountIn,
        fill.amountOut,
        fill.priceAfter,
      ]),
    );
    assert.deepEqual(first.candles, second.candles);
    assert.equal(first.planHash, second.planHash);
  });

  it("does not reshuffle the background tape when the plan changes", () => {
    const hold = runLaunchPlan({
      launch,
      plan: starterPlanById(launch, "hold"),
      flow: { shape: "slow-grind", seed: 11 },
    });
    const ladder = runLaunchPlan({
      launch,
      plan: starterPlanById(launch, "market-cap-ladder"),
      flow: { shape: "slow-grind", seed: 11 },
    });
    assert.deepEqual(hold.backgroundTape, ladder.backgroundTape);
  });

  it("tags fills as creator or crowd and reports the disclosed ledger", () => {
    const result = runLaunchPlan({
      launch,
      plan: starterPlanById(launch, "disclosed-first-buy"),
      flow: { shape: "healthy-buy-wave", seed: 42 },
    });
    assert.match(result.disclaimer, /disclosed-plan/);
    assert.equal(result.fakeMoney, true);
    const creatorFills = result.fills.filter((fill) => fill.actor === "creator");
    const crowdFills = result.fills.filter((fill) => fill.actor === "crowd");
    assert.equal(creatorFills.length, 1);
    assert.equal(creatorFills[0].source, "plan");
    assert.ok(crowdFills.length >= 100 && crowdFills.length <= 300);
    assert.ok(Number(result.creator.costQuote) > 0);
    assert.ok(Number(result.creator.remainingBag) > 0);
    assert.ok(Number(result.quotes.creatorQuoteIn) > 0);
    assert.ok(Number(result.quotes.crowdQuoteIn) > 0);
    assert.ok(result.candles.length > 1);
    assert.ok(result.ordinaryBuyer.tokensBoughtAtOpen !== "0");
    assert.equal(typeof result.ordinaryBuyer.sellImpactBps, "number");
  });

  it("lists market-cap rungs that never trigger on a dead launch", () => {
    const result = runLaunchPlan({
      launch,
      plan: starterPlanById(launch, "market-cap-ladder"),
      flow: { shape: "dead-launch", seed: 42 },
    });
    assert.equal(result.quotes.crowdQuoteIn, "0");
    assert.ok(
      result.untriggeredRungs.some((rung) => rung.rungId === "sell-2x"),
    );
    assert.ok(
      result.untriggeredRungs.some((rung) => rung.rungId === "sell-3x"),
    );
    assert.equal(result.bonded, false);
    assert.equal(result.timeToBondSeconds, null);
  });

  it("records time to bond on a near-instant bond shape", () => {
    const result = runLaunchPlan({
      launch,
      plan: starterPlanById(launch, "hold"),
      flow: { shape: "near-instant-bond", seed: 42 },
    });
    const crowdFills = result.fills.filter((fill) => fill.actor === "crowd");
    assert.ok(crowdFills.length >= 100 && crowdFills.length <= 300);
    assert.equal(result.bonded, true);
    assert.ok(result.timeToBondSeconds !== null);
    assert.ok((result.timeToBondSeconds ?? 999) <= 90);
  });

  it("includes second-leg and custom shapes in a full rehearsal", () => {
    const second = runLaunchPlan({
      launch,
      plan: starterPlanById(launch, "hold"),
      flow: { shape: "second-leg", seed: 5 },
    });
    const custom = runLaunchPlan({
      launch,
      flow: {
        shape: "custom",
        seed: 5,
        custom: { intensity: 0.5, buyProbability: 0.7, durationSeconds: 500 },
      },
    });
    assert.ok(second.fills.filter((fill) => fill.actor === "crowd").length >= 100);
    assert.ok(custom.fills.filter((fill) => fill.actor === "crowd").length >= 100);
    assert.ok(second.candles.length > 1);
  });

  it("fires sliced disclosed sells after the parent delay", () => {
    const result = runLaunchPlan({
      launch,
      plan: starterPlanById(launch, "first-buy-then-time-slice"),
      flow: { shape: "healthy-buy-wave", seed: 42 },
    });
    const slices = result.fills.filter((fill) => fill.rungId === "time-slice-sell");
    assert.equal(slices.length, 4);
    assert.ok(slices.every((fill) => fill.actor === "creator" && fill.side === "sell"));
    assert.ok(Number(result.creator.proceedsQuote) > 0);
  });

  it("ships starter plans as disclosed examples", () => {
    const plans = starterPlans(launch);
    assert.ok(plans.length >= 4);
    assert.ok(plans.some((plan) => plan.id === "hold"));
    assert.ok(plans.some((plan) => plan.rungs.some((rung) => rung.trigger.type === "at-bond")));
  });

  it("keeps generation and quoting fast", () => {
    const started = Date.now();
    for (const shape of ACTIVE_SHAPES) {
      const result = runLaunchPlan({
        launch,
        plan: starterPlanById(launch, "hold"),
        flow: { shape, seed: 42 },
      });
      const crowd = result.fills.filter((fill) => fill.actor === "crowd").length;
      assert.ok(crowd >= 100 && crowd <= 300, `${shape} produced ${crowd} crowd fills`);
    }
    assert.ok(Date.now() - started < 8000);
  });
});
