import type { LaunchConfig } from "@/lib/drydock/contract";
import {
  createDesignSession,
  currentMarketCap,
  defaultDesignHolders,
} from "@/lib/drydock/session";
import { formatQuoteUi, quoteThresholdUi } from "./scenario";
import type { LaunchPlan } from "./types";

/** First disclosed buy is 5% of this launch's bond target. */
export const STARTER_BUY_FRACTION = 0.05;
/** Dip buy is half the starter first buy. */
export const STARTER_DIP_FRACTION = 0.025;

export function starterBuyQuote(launch: LaunchConfig): string {
  return formatQuoteUi(
    Math.max(quoteThresholdUi(launch) * STARTER_BUY_FRACTION, 0),
    launch.quoteDecimals,
  );
}

export function starterDipQuote(launch: LaunchConfig): string {
  return formatQuoteUi(
    Math.max(quoteThresholdUi(launch) * STARTER_DIP_FRACTION, 0),
    launch.quoteDecimals,
  );
}

/**
 * Example disclosed plans. Sizes are rehearsal inputs, not recommendations.
 */
export function starterPlans(launch: LaunchConfig): LaunchPlan[] {
  const openCap = openingMarketCap(launch);
  const twoX = scaleCap(openCap, 2);
  const threeX = scaleCap(openCap, 3);
  const half = scaleCap(openCap, 0.7);
  const firstBuy = starterBuyQuote(launch);
  const dipBuy = starterDipQuote(launch);

  return [
    {
      id: "hold",
      name: "Hold",
      summary: "No disclosed creator buys or sells. The tape is crowd flow only.",
      rungs: [],
    },
    {
      id: "disclosed-first-buy",
      name: "Disclosed first buy",
      summary: "One labeled creator buy at launch. No later sells.",
      rungs: [
        {
          id: "first-buy",
          label: "Buy at launch",
          side: "buy",
          trigger: { type: "launch" },
          size: { kind: "quote", amount: firstBuy },
        },
      ],
    },
    {
      id: "first-buy-then-time-slice",
      name: "First buy, then time-sliced sells",
      summary:
        "Disclosed first buy, then four equal bag clips after delays. Each clip is labeled.",
      rungs: [
        {
          id: "first-buy",
          label: "Buy at launch",
          side: "buy",
          trigger: { type: "launch" },
          size: { kind: "quote", amount: firstBuy },
        },
        {
          id: "time-slice-sell",
          label: "Sell a quarter of the bag in four clips",
          side: "sell",
          trigger: { type: "elapsed-seconds", seconds: 120 },
          size: { kind: "bag-share-bps", bps: 2500 },
          slice: { count: 4, intervalSeconds: 60 },
        },
      ],
    },
    {
      id: "market-cap-ladder",
      name: "Market-cap sell ladder",
      summary:
        "Disclosed first buy, then sell clips if display market cap reaches labeled levels.",
      rungs: [
        {
          id: "first-buy",
          label: "Buy at launch",
          side: "buy",
          trigger: { type: "launch" },
          size: { kind: "quote", amount: firstBuy },
        },
        {
          id: "sell-2x",
          label: "Sell 20% of the bag at 2× open market cap",
          side: "sell",
          trigger: { type: "market-cap-at-or-above", marketCapQuote: twoX },
          size: { kind: "bag-share-bps", bps: 2000 },
        },
        {
          id: "sell-3x",
          label: "Sell 20% of the bag at 3× open market cap",
          side: "sell",
          trigger: { type: "market-cap-at-or-above", marketCapQuote: threeX },
          size: { kind: "bag-share-bps", bps: 2000 },
        },
      ],
    },
    {
      id: "bond-and-dip",
      name: "Bond clip and dip buy",
      summary:
        "Disclosed first buy, a labeled sell at bond, and a labeled buy if market cap falls.",
      rungs: [
        {
          id: "first-buy",
          label: "Buy at launch",
          side: "buy",
          trigger: { type: "launch" },
          size: { kind: "quote", amount: firstBuy },
        },
        {
          id: "sell-at-bond",
          label: "Sell 25% of the bag at bond",
          side: "sell",
          trigger: { type: "at-bond" },
          size: { kind: "bag-share-bps", bps: 2500 },
        },
        {
          id: "buy-dip",
          label: "Buy if market cap is at or below the labeled dip",
          side: "buy",
          trigger: { type: "market-cap-at-or-below", marketCapQuote: half },
          size: { kind: "quote", amount: dipBuy },
        },
      ],
    },
  ];
}

export function starterPlanById(
  launch: LaunchConfig,
  id: string,
): LaunchPlan | undefined {
  return starterPlans(launch).find((plan) => plan.id === id);
}

function openingMarketCap(launch: LaunchConfig): string {
  const session = createDesignSession(launch, defaultDesignHolders(launch));
  return currentMarketCap(session);
}

function scaleCap(marketCap: string, factor: number): string {
  const value = Number(marketCap) * factor;
  if (!Number.isFinite(value)) return marketCap;
  return value.toFixed(9).replace(/\.?0+$/, "") || "0";
}
