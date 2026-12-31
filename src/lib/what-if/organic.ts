import { loadMarketTape } from "@/lib/market-tape/fetch";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import { trimDecimal } from "@/lib/live-token/amounts";
import type { OrganicBuyAbsorption } from "./types";

export interface OrganicBuyEstimate {
  absorption: OrganicBuyAbsorption;
  buyQuotePerMinute: number;
  buyQuotePerChunk: number;
}

export async function estimateOrganicBuys(params: {
  market: ResolvedLiveMarket | undefined;
  lookbackSeconds: number;
  durationMinutes: number;
  chunkCount: number;
  quoteAsset: string;
  absorb: boolean;
}): Promise<OrganicBuyEstimate> {
  const unknown: OrganicBuyEstimate = {
    absorption: {
      status: "unknown",
      lookbackSeconds: params.lookbackSeconds,
      buyQuotePerMinute: "0",
      quoteAsset: params.quoteAsset,
    },
    buyQuotePerMinute: 0,
    buyQuotePerChunk: 0,
  };
  if (!params.market) {
    return unknown;
  }
  try {
    const tape = await loadMarketTape(params.market);
    if (tape.freshness.status === "unknown" && tape.trades.length === 0) {
      return unknown;
    }
    const cutoff = Math.floor(Date.now() / 1000) - params.lookbackSeconds;
    let buyQuote = 0;
    for (const trade of tape.trades) {
      if (trade.side !== "buy") continue;
      if (trade.timestampUnix < cutoff) continue;
      const amount = Number(trade.quoteAmount);
      if (Number.isFinite(amount) && amount > 0) {
        buyQuote += amount;
      }
    }
    const minutes = params.lookbackSeconds / 60;
    const buyQuotePerMinute = minutes > 0 ? buyQuote / minutes : 0;
    const chunkMinutes = params.durationMinutes / Math.max(1, params.chunkCount);
    return {
      absorption: {
        status: "estimated",
        lookbackSeconds: params.lookbackSeconds,
        buyQuotePerMinute: trimDecimal(buyQuotePerMinute.toFixed(8)),
        quoteAsset: params.quoteAsset,
      },
      buyQuotePerMinute,
      buyQuotePerChunk: params.absorb ? buyQuotePerMinute * chunkMinutes : 0,
    };
  } catch {
    return unknown;
  }
}
