import { asDecimal, asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { computeWalletFlow } from "@/lib/token-analytics/pnl";
import {
  UNKNOWN_COST_BASIS,
  type CostBasis,
} from "./types";

export interface CostBasisEstimate {
  costBasis: CostBasis;
  unrealizedPnlMultiple: number | null;
  remainingCostQuote: number | null;
}

function roundMultiple(value: number): number {
  return Math.round(value * 100) / 100;
}

export function estimateCostBasis(args: {
  wallet: string;
  tradesOldestFirst: TapeTrade[];
  remainingBag: string | null;
  currentPrice: string | null;
  quoteAsset: string;
  tapeKnown: boolean;
}): CostBasisEstimate {
  const unknown: CostBasisEstimate = {
    costBasis: UNKNOWN_COST_BASIS(args.quoteAsset),
    unrealizedPnlMultiple: null,
    remainingCostQuote: null,
  };
  if (!args.tapeKnown || args.currentPrice === null || args.remainingBag === null) {
    return unknown;
  }

  const flow = computeWalletFlow(
    args.wallet,
    args.tradesOldestFirst,
    args.remainingBag,
    args.currentPrice,
  );
  if (
    flow.realizedPnlStatus !== "computed" ||
    flow.costBasisQuote === null ||
    flow.unrealizedPnlStatus !== "computed"
  ) {
    return unknown;
  }

  const remaining = asNumber(args.remainingBag);
  const remainingCost = asNumber(flow.costBasisQuote);
  if (!(remaining > 0) || remainingCost < 0) {
    return unknown;
  }

  const quotePerToken = remainingCost / remaining;
  if (!Number.isFinite(quotePerToken) || quotePerToken < 0) {
    return unknown;
  }

  const price = asNumber(args.currentPrice);
  const multiple =
    quotePerToken > 0 && Number.isFinite(price) && price >= 0
      ? roundMultiple(price / quotePerToken)
      : quotePerToken === 0 && price > 0
        ? null
        : quotePerToken === 0
          ? 1
          : null;

  return {
    costBasis: {
      status: "estimated",
      quotePerToken: asDecimal(quotePerToken),
      quoteAsset: args.quoteAsset,
      method: "average-observed-buys",
    },
    unrealizedPnlMultiple: multiple,
    remainingCostQuote: remainingCost,
  };
}
