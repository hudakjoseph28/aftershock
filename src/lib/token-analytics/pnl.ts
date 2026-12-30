import { asDecimal, asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";

export interface WalletFlow {
  wallet: string;
  buyCount: number;
  sellCount: number;
  buyTokenAmount: string;
  sellTokenAmount: string;
  buyQuote: string;
  sellQuote: string;
  netTokenFlow: string;
  netQuoteFlow: string;
  realizedPnlQuote: string | null;
  realizedPnlStatus: "computed" | "cost-basis-unknown";
  unrealizedPnlQuote: string | null;
  unrealizedPnlStatus: "computed" | "cost-basis-unknown" | "bag-unknown";
  remainingBag: string | null;
  costBasisQuote: string | null;
  note?: string;
}

export function computeWalletFlow(
  wallet: string,
  tradesOldestFirst: TapeTrade[],
  remainingBag: string | null,
  currentPrice: string,
): WalletFlow {
  let buyCount = 0;
  let sellCount = 0;
  let buyTokens = 0;
  let sellTokens = 0;
  let buyQuote = 0;
  let sellQuote = 0;
  let inventory = 0;
  let cost = 0;
  let realized = 0;
  let costKnown = true;
  let unmatchedSell = false;

  for (const trade of tradesOldestFirst) {
    const tokens = asNumber(trade.tokenAmount);
    const quote = asNumber(trade.quoteAmount);
    if (trade.side === "buy") {
      buyCount += 1;
      buyTokens += tokens;
      buyQuote += quote;
      inventory += tokens;
      cost += quote;
      continue;
    }
    sellCount += 1;
    sellTokens += tokens;
    sellQuote += quote;
    if (inventory <= 0 || costKnown === false) {
      costKnown = false;
      unmatchedSell = true;
      inventory = Math.max(0, inventory - tokens);
      continue;
    }
    const covered = Math.min(tokens, inventory);
    const avg = cost / inventory;
    const coveredQuote = quote * (covered / tokens);
    realized += coveredQuote - avg * covered;
    inventory -= covered;
    cost -= avg * covered;
    if (tokens - covered > 1e-9) {
      costKnown = false;
      unmatchedSell = true;
    }
  }

  const remaining = remainingBag === null ? null : asNumber(remainingBag);
  let note: string | undefined;
  if (unmatchedSell) {
    note =
      "Cost basis is unknown because a sell was larger than the buys observed on the keyless tape.";
  } else if (
    remaining !== null &&
    Math.abs(remaining - inventory) > Math.max(1e-6, remaining * 0.01)
  ) {
    costKnown = false;
    note =
      "Cost basis is unknown because the current bag does not match buys minus sells on the observed tape. Tokens may have been transferred.";
  }

  const realizedStatus = costKnown ? "computed" : "cost-basis-unknown";
  let unrealized: string | null = null;
  let unrealizedStatus: WalletFlow["unrealizedPnlStatus"] = "cost-basis-unknown";
  if (remaining === null) {
    unrealizedStatus = "bag-unknown";
  } else if (costKnown) {
    unrealized = asDecimal(remaining * asNumber(currentPrice) - Math.max(0, cost));
    unrealizedStatus = "computed";
  }

  return {
    wallet,
    buyCount,
    sellCount,
    buyTokenAmount: asDecimal(buyTokens),
    sellTokenAmount: asDecimal(sellTokens),
    buyQuote: asDecimal(buyQuote),
    sellQuote: asDecimal(sellQuote),
    netTokenFlow: asDecimal(buyTokens - sellTokens),
    netQuoteFlow: asDecimal(sellQuote - buyQuote),
    realizedPnlQuote: costKnown ? asDecimal(realized) : null,
    realizedPnlStatus: realizedStatus,
    unrealizedPnlQuote: unrealized,
    unrealizedPnlStatus: unrealizedStatus,
    remainingBag,
    costBasisQuote: costKnown ? asDecimal(Math.max(0, cost)) : null,
    note,
  };
}
