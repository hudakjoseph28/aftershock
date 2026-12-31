import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drydockEngine } from "@/lib/drydock/engine";
import { LAUNCH_PRESETS } from "@/lib/drydock/presets";
import type { HolderGroup, LaunchConfig } from "@/lib/drydock/contract";

const launch: LaunchConfig = LAUNCH_PRESETS[0].config;

const emptyHolders: HolderGroup[] = [
  {
    id: "curve-vault",
    kind: "curve-vault",
    label: "Curve vault",
    tokenAmount: "800000000",
    supplyShareBps: 8000,
    walletCount: 1,
    isPoolInventory: true,
  },
  {
    id: "dev-bag",
    kind: "dev-bag",
    label: "Dev bag",
    tokenAmount: "0",
    supplyShareBps: 0,
    walletCount: 1,
    isPoolInventory: false,
  },
];

describe("drydock DBC quotes", () => {
  it("labels every engine response as simulated DBC math", async () => {
    const info = await drydockEngine.getEngineInfo();
    assert.equal(info.ok, true);
    if (!info.ok) return;
    assert.equal(info.value.engine.quoteKind, "live");
    assert.equal(info.value.engine.fakeMoney, true);
    assert.equal(info.value.engine.wallet, false);
    assert.equal(info.value.engine.transactions, false);
    assert.match(info.value.engine.disclaimer, /Read-only analysis/);
  });

  it("quotes 0.01 SOL on the small practice curve at about 13.8% of supply", async () => {
    const quote = await drydockEngine.quoteTrade({
      mode: "design",
      launch,
      side: "buy",
      amountQuote: "0.01",
    });
    assert.equal(quote.ok, true);
    if (!quote.ok) return;
    assert.equal(quote.value.amountOut, "137919010.142831");
    assert.equal(quote.value.feeBps, 100);
    assert.equal(quote.value.poolAfter.quoteReserve, "0.0099");
    const share = Number(quote.value.amountOut) / 1_000_000_000;
    assert.ok(share > 0.137 && share < 0.139);
    assert.ok(Number(quote.value.priceImpact.priceAfter) > Number(quote.value.priceImpact.priceBefore));
    assert.ok(Number(quote.value.poolAfter.price) < 1e-9);
  });

  it("keeps a second sequential buy on the same price scale", async () => {
    const scenario = await drydockEngine.runScenario({
      scenario: {
        mode: "design",
        launch,
        holderGroups: emptyHolders,
        steps: [
          {
            id: "buy-1",
            label: "First buy",
            trigger: { type: "immediate" },
            action: {
              type: "trade",
              actorGroupId: "dev-bag",
              side: "buy",
              amountQuote: "0.01",
            },
          },
          {
            id: "buy-2",
            label: "Second buy",
            trigger: { type: "after-step", stepId: "buy-1" },
            action: {
              type: "trade",
              actorGroupId: "retail",
              side: "buy",
              amountQuote: "0.05",
            },
          },
        ],
      },
    });
    assert.equal(scenario.ok, true);
    if (!scenario.ok) return;
    const second = scenario.value.result.fills[1];
    assert.ok(Number(second.priceAfter) > Number(second.priceBefore));
    assert.ok(Number(second.priceAfter) < 1e-9);
    assert.equal(second.priceBefore, scenario.value.result.fills[0].priceAfter);
  });
});

describe("drydock chained scenario and exits", () => {
  it("leaves the creator at zero until a simulated buy, then fills a later sell at the post-buy price", async () => {
    const start = await drydockEngine.runScenario({
      scenario: {
        mode: "design",
        launch,
        holderGroups: emptyHolders,
        steps: [],
      },
    });
    assert.equal(start.ok, true);
    if (!start.ok) return;
    assert.equal(
      start.value.result.holderGroupsAfter.find((group) => group.id === "dev-bag")
        ?.tokenAmount,
      "0",
    );

    const chained = await drydockEngine.runScenario({
      scenario: {
        mode: "design",
        launch,
        holderGroups: emptyHolders,
        steps: [
          {
            id: "user-buy",
            label: "Buy with 0.05 fake SOL",
            trigger: { type: "immediate" },
            action: {
              type: "trade",
              actorGroupId: "dev-bag",
              side: "buy",
              amountQuote: "0.05",
            },
          },
          {
            id: "then-sell",
            label: "Then sell a clip of the bag",
            trigger: { type: "after-step", stepId: "user-buy" },
            action: {
              type: "trade",
              actorGroupId: "dev-bag",
              side: "sell",
              supplyShareBps: 2500,
            },
          },
        ],
      },
    });
    assert.equal(chained.ok, true);
    if (!chained.ok) return;
    const [buy, sell] = chained.value.result.fills;
    assert.equal(buy.quoteKind, "dbc");
    assert.equal(sell.priceBefore, buy.priceAfter);
    assert.ok(sell.priceImpact.impactBps < 0);
    assert.equal(chained.value.result.chart.every((point) => point.source === "simulated"), true);
    assert.equal(chained.value.result.skippedSteps.length, 0);
  });

  it("moves the chart 0% on an off-chart sale, then moves it when those buyers sell", async () => {
    const bought = await drydockEngine.runScenario({
      scenario: {
        mode: "design",
        launch,
        holderGroups: emptyHolders,
        steps: [
          {
            id: "buy",
            label: "Buy",
            trigger: { type: "immediate" },
            action: {
              type: "trade",
              actorGroupId: "dev-bag",
              side: "buy",
              amountQuote: "0.05",
            },
          },
        ],
      },
    });
    assert.equal(bought.ok, true);
    if (!bought.ok) return;

    const compared = await drydockEngine.compareExitPaths({
      mode: "design",
      launch,
      holderGroups: emptyHolders,
      steps: [
        {
          id: "buy",
          label: "Buy",
          trigger: { type: "immediate" },
          action: {
            type: "trade",
            actorGroupId: "dev-bag",
            side: "buy",
            amountQuote: "0.05",
          },
        },
      ],
      sellerGroupId: "dev-bag",
      buyerGroupId: "otc-buyers",
      tokenAmount: "10000000",
      offChartQuoteAmount: "0.001",
      laterSellDelaySeconds: 30,
    });
    assert.equal(compared.ok, true);
    if (!compared.ok) return;
    assert.equal(compared.value.offChartThenLaterSell.impactAfterFirstEventBps, 0);
    assert.equal(
      compared.value.offChartThenLaterSell.priceAfterFirstEvent,
      bought.value.result.poolAfter.price,
    );
    assert.ok(compared.value.chartDump.impactAfterFirstEventBps < 0);
    assert.ok(compared.value.offChartThenLaterSell.impactAfterLaterSellBps < 0);
    assert.equal(
      compared.value.offChartThenLaterSell.priceAfterLaterSell,
      compared.value.chartDump.priceAfterLaterSell,
    );
  });

  it("applies a labeled background buy between sliced sells", async () => {
    const buyThenSlice = {
      mode: "design" as const,
      launch,
      holderGroups: emptyHolders,
      steps: [
        {
          id: "buy",
          label: "Buy",
          trigger: { type: "immediate" as const },
          action: {
            type: "trade" as const,
            actorGroupId: "dev-bag",
            side: "buy" as const,
            amountQuote: "0.05",
          },
        },
        {
          id: "sell-1",
          label: "First slice",
          trigger: { type: "after-step" as const, stepId: "buy" },
          action: {
            type: "trade" as const,
            actorGroupId: "dev-bag",
            side: "sell" as const,
            supplyShareBps: 2000,
          },
        },
        {
          id: "sell-2",
          label: "Second slice",
          trigger: { type: "after-step" as const, stepId: "sell-1" },
          action: {
            type: "trade" as const,
            actorGroupId: "dev-bag",
            side: "sell" as const,
            supplyShareBps: 2000,
          },
        },
      ],
    };

    const plain = await drydockEngine.runScenario({ scenario: buyThenSlice });
    const flowed = await drydockEngine.runScenario({
      scenario: {
        ...buyThenSlice,
        backgroundFlow: {
          label: "Assumed background flow",
          buyQuote: "0.02",
        },
      },
    });
    assert.equal(plain.ok, true);
    assert.equal(flowed.ok, true);
    if (!plain.ok || !flowed.ok) return;
    assert.equal(plain.value.result.backgroundFlow, undefined);
    assert.equal(flowed.value.result.backgroundFlow?.assumption, true);
    assert.equal(
      flowed.value.result.backgroundFlow?.label,
      "Assumed background flow",
    );
    assert.ok((flowed.value.result.backgroundFlow?.appliedFills ?? 0) > 0);
    const plainSecond = plain.value.result.fills.find((fill) => fill.stepId === "sell-2");
    const flowedSecond = flowed.value.result.fills.find((fill) => fill.stepId === "sell-2");
    assert.ok(plainSecond && flowedSecond);
    assert.notEqual(flowedSecond.priceBefore, plainSecond.priceBefore);
    assert.equal(
      flowed.value.result.fills.some(
        (fill) =>
          fill.stepId === "background-flow" &&
          fill.note?.includes("Assumed background flow"),
      ),
      true,
    );
  });

  it("returns zero impact rows when the creator bag is still empty", async () => {
    const preview = await drydockEngine.impactPreview({
      mode: "design",
      launch,
      holderGroups: emptyHolders,
    });
    assert.equal(preview.ok, true);
    if (!preview.ok) return;
    assert.deepEqual(
      preview.value.rows.map((row) => row.quoteOut),
      ["0", "0", "0", "0"],
    );
  });
});

describe("drydock request isolation and designed holders", () => {
  const bags = LAUNCH_PRESETS.find((preset) => preset.id === "bags-default")!.config;
  const designed: HolderGroup[] = [
    {
      id: "dev-bag",
      kind: "dev-bag",
      label: "Dev bag",
      tokenAmount: "0",
      supplyShareBps: 0,
      walletCount: 1,
      isPoolInventory: false,
    },
    {
      id: "stress",
      kind: "custom",
      label: "Test holder",
      tokenAmount: "100000000",
      supplyShareBps: 1000,
      walletCount: 1,
      isPoolInventory: false,
    },
  ];

  it("quotes home impact from the designed holder bag without a shared pin", async () => {
    const preview = await drydockEngine.impactPreview({
      mode: "design",
      launch: bags,
      holderGroups: designed,
      sellerGroupId: "stress",
    });
    assert.equal(preview.ok, true);
    if (!preview.ok) return;
    assert.ok(Number(preview.value.rows[0].quoteOut) > 0);
    assert.ok(preview.value.rows[0].priceImpact.impactBps < 0);
  });

  it("lets a designed holder sell in a fresh scenario", async () => {
    const ran = await drydockEngine.runScenario({
      scenario: {
        mode: "design",
        launch: bags,
        holderGroups: designed,
        steps: [
          {
            id: "stress-sell",
            label: "Test holder sells",
            trigger: { type: "immediate" },
            action: {
              type: "trade",
              actorGroupId: "stress",
              side: "sell",
              amountBase: "1000000",
            },
          },
        ],
      },
    });
    assert.equal(ran.ok, true);
    if (!ran.ok) return;
    assert.equal(ran.value.result.skippedSteps.length, 0);
    assert.equal(ran.value.result.fills.length, 1);
    assert.ok(ran.value.result.fills[0].priceImpact.impactBps < 0);
  });

  it("keeps concurrent quotes independent", async () => {
    const [withHolder, withoutHolder] = await Promise.all([
      drydockEngine.impactPreview({
        mode: "design",
        launch: bags,
        holderGroups: designed,
        sellerGroupId: "stress",
      }),
      drydockEngine.impactPreview({
        mode: "design",
        launch: bags,
        holderGroups: emptyHolders,
        sellerGroupId: "dev-bag",
      }),
    ]);
    assert.equal(withHolder.ok, true);
    assert.equal(withoutHolder.ok, true);
    if (!withHolder.ok || !withoutHolder.ok) return;
    assert.ok(Number(withHolder.value.rows[0].quoteOut) > 0);
    assert.equal(withoutHolder.value.rows[0].quoteOut, "0");
  });

  it("fills the curve and continues a larger buy on DAMM v2", async () => {
    const quote = await drydockEngine.quoteTrade({
      mode: "design",
      launch,
      side: "buy",
      amountQuote: "0.3",
    });
    assert.equal(quote.ok, true);
    if (!quote.ok) return;
    assert.equal(quote.value.amountIn, "0.3");
    assert.equal(quote.value.poolAfter.migrated, true);
    assert.match(quote.value.note ?? "", /DAMM v2/);
  });

  it("compares exits from explicit scenario steps", async () => {
    const steps = [
      {
        id: "buy",
        label: "Buy",
        trigger: { type: "immediate" as const },
        action: {
          type: "trade" as const,
          actorGroupId: "dev-bag",
          side: "buy" as const,
          amountQuote: "0.05",
        },
      },
    ];
    const ran = await drydockEngine.runScenario({
      scenario: { mode: "design", launch, holderGroups: emptyHolders, steps },
    });
    const compared = await drydockEngine.compareExitPaths({
      mode: "design",
      launch,
      holderGroups: emptyHolders,
      steps,
      sellerGroupId: "dev-bag",
      buyerGroupId: "otc",
      tokenAmount: "1000000",
      offChartQuoteAmount: "0.001",
      laterSellDelaySeconds: 5,
    });
    assert.equal(ran.ok, true);
    assert.equal(compared.ok, true);
    if (!ran.ok || !compared.ok) return;
    assert.equal(
      compared.value.offChartThenLaterSell.priceAfterFirstEvent,
      ran.value.result.poolAfter.price,
    );
  });
});
