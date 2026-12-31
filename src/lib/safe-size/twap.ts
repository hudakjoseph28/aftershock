import { loadMarketTape } from "@/lib/market-tape/fetch";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import { parseUiToAtoms, splitChunks } from "./math";
import type { PoolSimulator } from "./sim";

export const ORGANIC_BUY_LOOKBACK_SECONDS = 300;

export interface Top5Seller {
  wallet: string;
  bagAtoms: bigint;
}

export interface OrganicBuyFlow {
  status: "estimated" | "unknown" | "off";
  lookbackSeconds: number;
  buyQuoteAtomsPerChunk: bigint;
}

export async function estimateOrganicBuyFlow(params: {
  market: ResolvedLiveMarket;
  absorbOrganicBuys: boolean;
  durationMinutes: number;
  chunkCount: number;
  quoteDecimals: number;
}): Promise<OrganicBuyFlow> {
  if (!params.absorbOrganicBuys) {
    return {
      status: "off",
      lookbackSeconds: ORGANIC_BUY_LOOKBACK_SECONDS,
      buyQuoteAtomsPerChunk: BigInt(0),
    };
  }
  try {
    const tape = await loadMarketTape(params.market);
    if (tape.freshness.status === "unknown" || tape.trades.length === 0) {
      return {
        status: "unknown",
        lookbackSeconds: ORGANIC_BUY_LOOKBACK_SECONDS,
        buyQuoteAtomsPerChunk: BigInt(0),
      };
    }
    const cutoff =
      Math.floor(Date.now() / 1000) - ORGANIC_BUY_LOOKBACK_SECONDS;
    let buyQuoteAtoms = BigInt(0);
    for (const trade of tape.trades) {
      if (trade.side !== "buy") continue;
      if (trade.timestampUnix < cutoff) continue;
      buyQuoteAtoms += parseUiToAtoms(trade.quoteAmount, params.quoteDecimals);
    }
    const lookbackMinutes = ORGANIC_BUY_LOOKBACK_SECONDS / 60;
    const chunkMinutes = params.durationMinutes / params.chunkCount;
    const perChunk =
      lookbackMinutes > 0
        ? (buyQuoteAtoms * BigInt(Math.round(chunkMinutes * 1000))) /
          BigInt(Math.round(lookbackMinutes * 1000))
        : BigInt(0);
    return {
      status: "estimated",
      lookbackSeconds: ORGANIC_BUY_LOOKBACK_SECONDS,
      buyQuoteAtomsPerChunk: perChunk,
    };
  } catch {
    return {
      status: "unknown",
      lookbackSeconds: ORGANIC_BUY_LOOKBACK_SECONDS,
      buyQuoteAtomsPerChunk: BigInt(0),
    };
  }
}

export function applyTop5Twap(params: {
  pool: PoolSimulator;
  sellers: Top5Seller[];
  chunkCount: number;
  organicBuyQuoteAtomsPerChunk: bigint;
}): boolean {
  const sellerChunks = params.sellers.map((seller) =>
    splitChunks(seller.bagAtoms, params.chunkCount),
  );
  for (let chunk = 0; chunk < params.chunkCount; chunk += 1) {
    let sold = BigInt(0);
    for (const chunks of sellerChunks) {
      sold += chunks[chunk] ?? BigInt(0);
    }
    if (sold > BigInt(0)) {
      const fill = params.pool.sellBase(sold);
      if (!fill) return false;
    }
    if (params.organicBuyQuoteAtomsPerChunk > BigInt(0)) {
      const bought = params.pool.buyQuote(params.organicBuyQuoteAtomsPerChunk);
      if (!bought) {
        // Absorption is optional. Keep the post-sell state if the buy cannot fill.
      }
    }
  }
  return true;
}
