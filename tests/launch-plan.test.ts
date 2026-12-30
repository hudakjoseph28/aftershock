import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LAUNCH_PRESETS, presetById } from "@/lib/drydock/presets";
import { formatUiAmount } from "@/lib/drydock/amounts";
import { POST } from "@/app/v1/launch-plan/route";
import {
  DEFAULT_FLOW_SHAPE,
  STARTER_BUY_FRACTION,
  generateBackgroundTape,
  runLaunchPlan,
  starterBuyQuote,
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

  it("bonds near-instant flow on every launch preset", () => {
    for (const preset of LAUNCH_PRESETS) {
      const threshold = Number(
        formatUiAmount(
          BigInt(preset.config.migrationQuoteThreshold),
          preset.config.quoteDecimals,
        ),
      );
      for (const seed of [7, 42, 99]) {
        const result = runLaunchPlan({
          launch: preset.config,
          plan: starterPlanById(preset.config, "hold"),
          flow: { shape: "near-instant-bond", seed },
        });
        assert.equal(result.bonded, true, `${preset.id} seed ${seed} did not bond`);
        assert.ok(result.timeToBondSeconds !== null);
        assert.ok((result.timeToBondSeconds ?? 999) <= 90);
        const bondIndex = result.fills.findIndex(
          (fill) => fill.tSeconds === result.timeToBondSeconds,
        );
        const reserve = Number(result.chart[bondIndex + 1]?.quoteReserve ?? 0);
        assert.ok(
          reserve + 1e-9 >= threshold,
          `${preset.id} seed ${seed} reserve ${reserve} < ${threshold}`,
        );
      }
    }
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

  it("scales starter buys to a fraction of each preset bond target", () => {
    const bags = presetById("bags-default")!.config;
    const practiceBuy = starterBuyQuote(launch);
    const bagsBuy = starterBuyQuote(bags);
    assert.equal(practiceBuy, "0.01");
    assert.equal(bagsBuy, "4.25");
    assert.notEqual(bagsBuy, "0.01");
    for (const preset of LAUNCH_PRESETS) {
      const threshold = Number(
        formatUiAmount(
          BigInt(preset.config.migrationQuoteThreshold),
          preset.config.quoteDecimals,
        ),
      );
      const buy = Number(starterBuyQuote(preset.config));
      assert.ok(Math.abs(buy / threshold - STARTER_BUY_FRACTION) < 1e-6);
      const first = starterPlanById(preset.config, "disclosed-first-buy");
      assert.equal(first?.rungs[0]?.size.kind, "quote");
      if (first?.rungs[0]?.size.kind === "quote") {
        assert.equal(first.rungs[0].size.amount, starterBuyQuote(preset.config));
      }
    }
  });

  it("replays the same scenario path and keeps the base tape intact", () => {
    const bags = presetById("bags-default")!.config;
    const scenario = {
      creatorInitialBuy: "2.5",
      snipers: 3,
      clippers: 2,
      bondDip: true,
      timeSlicedSells: true,
      buyWave: true,
    };
    const request = {
      launch: bags,
      plan: starterPlanById(bags, "hold"),
      flow: { shape: "healthy-buy-wave" as const, seed: 42 },
      scenario,
    };
    const first = runLaunchPlan(request);
    const second = runLaunchPlan(request);
    assert.deepEqual(first.fills, second.fills);
    assert.deepEqual(first.backgroundTape, second.backgroundTape);
    assert.equal(first.planHash, second.planHash);
    const baseline = runLaunchPlan({
      launch: bags,
      plan: starterPlanById(bags, "hold"),
      flow: { shape: "healthy-buy-wave", seed: 42 },
    });
    assert.deepEqual(
      baseline.backgroundTape,
      first.backgroundTape.filter((intent) => intent.id.startsWith("crowd-")),
    );
    assert.equal(
      first.fills.find((fill) => fill.actor === "creator" && fill.side === "buy")
        ?.amountIn,
      "2.5",
    );
    assert.equal(
      first.fills.filter((fill) => fill.actor === "creator" && fill.side === "sell")
        .length,
      4,
    );
    assert.equal(
      first.backgroundTape.filter((intent) => intent.id.startsWith("sniper-")).length,
      3,
    );
    assert.equal(
      first.backgroundTape.filter((intent) => intent.id.startsWith("clipper-")).length,
      4,
    );
    assert.equal(
      first.backgroundTape.filter((intent) => intent.id.startsWith("dip-")).length,
      4,
    );
    assert.equal(
      first.backgroundTape.filter((intent) => intent.id.startsWith("wave-")).length,
      24,
    );
  });

  it("accepts scenario inputs on the launch-plan route", async () => {
    const bags = presetById("bags-default")!.config;
    const response = await POST(
      new Request("http://localhost/v1/launch-plan", {
        method: "POST",
        body: JSON.stringify({
          launch: bags,
          starter: "hold",
          flow: { shape: "healthy-buy-wave", seed: 17 },
          scenario: { creatorInitialBuy: "1.5", snipers: true, buyWave: 8 },
        }),
      }),
    );
    const body = await response.json();
    assert.equal(response.status, 200, body.error?.message);
    assert.equal(body.value.result.scenario.creatorInitialBuy, "1.5");
    assert.equal(body.value.result.scenario.snipers, 3);
    assert.equal(body.value.result.scenario.buyWave, 8);
    assert.equal(
      body.value.result.fills.find(
        (fill: { actor: string; side: string }) =>
          fill.actor === "creator" && fill.side === "buy",
      )?.amountIn,
      "1.5",
    );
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
