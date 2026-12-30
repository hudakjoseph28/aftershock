import { asDecimal, asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";

export interface RemainingAfterTrade {
  amount: string | null;
  status: "reconstructed" | "unknown";
}

export function reconstructRemainingBags(
  currentBag: string | null,
  walletTradesOldestFirst: TapeTrade[],
): Map<string, RemainingAfterTrade> {
  const out = new Map<string, RemainingAfterTrade>();
  if (currentBag === null) {
    for (const trade of walletTradesOldestFirst) {
      out.set(trade.id, { amount: null, status: "unknown" });
    }
    return out;
  }

  let bag = asNumber(currentBag);
  for (let i = walletTradesOldestFirst.length - 1; i >= 0; i -= 1) {
    const trade = walletTradesOldestFirst[i];
    if (!trade) continue;
    out.set(trade.id, {
      amount: asDecimal(Math.max(0, bag)),
      status: bag < -1e-9 ? "unknown" : "reconstructed",
    });
    if (trade.side === "buy") {
      bag -= asNumber(trade.tokenAmount);
    } else {
      bag += asNumber(trade.tokenAmount);
    }
  }
  return out;
}
