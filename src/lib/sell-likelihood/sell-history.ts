import { asDecimal, asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { UNKNOWN_SELL_HISTORY, type SellHistory } from "./types";

export function observedSellHistory(args: {
  trades: TapeTrade[];
  remainingBag: string | null;
  tapeKnown: boolean;
}): SellHistory {
  if (!args.tapeKnown) {
    return { ...UNKNOWN_SELL_HISTORY };
  }

  const walletTrades = args.trades;
  if (walletTrades.length === 0) {
    // The tape loaded and this wallet did not trade on it. That is observed
    // "no sells", the same fact recent-selling already scores as known.
    if (args.remainingBag !== null) {
      return {
        status: "ok",
        hasSold: false,
        soldShareBps: 0,
        soldAmount: "0",
        sellCount: 0,
      };
    }
    return { ...UNKNOWN_SELL_HISTORY };
  }

  let sold = 0;
  let bought = 0;
  let sellCount = 0;
  for (const trade of walletTrades) {
    const tokens = asNumber(trade.tokenAmount);
    if (trade.side === "sell") {
      sold += tokens;
      sellCount += 1;
    } else {
      bought += tokens;
    }
  }

  const remaining =
    args.remainingBag === null ? null : asNumber(args.remainingBag);
  let observedBag: number | null = null;
  if (remaining !== null) {
    observedBag = Math.max(remaining + sold - bought, remaining, sold, bought);
  } else if (bought > 0) {
    observedBag = Math.max(bought, sold);
  }

  if (observedBag === null || observedBag <= 0) {
    if (sellCount === 0) {
      return {
        status: "ok",
        hasSold: false,
        soldShareBps: 0,
        soldAmount: "0",
        sellCount: 0,
      };
    }
    return { ...UNKNOWN_SELL_HISTORY };
  }

  const soldShareBps = Math.max(
    0,
    Math.min(10_000, Math.round((sold / observedBag) * 10_000)),
  );
  return {
    status: "ok",
    hasSold: sellCount > 0,
    soldShareBps: sellCount > 0 ? soldShareBps : 0,
    soldAmount: asDecimal(sold),
    sellCount,
  };
}
