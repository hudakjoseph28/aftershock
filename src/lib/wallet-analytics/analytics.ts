import type { EngineMeta } from "@/lib/live-token/contract";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import type { TapeTrade } from "@/lib/market-tape/types";
import { explainAnalyticsTrade } from "./explain";
import { largeSells, traceSellFlow } from "./flow";
import { createHistoryClient } from "./history";
import { suspectedLinksForWallet } from "./links";
import { loadAnalyticsMarket } from "./market";
import {
  DEFAULT_TOP_HOLDERS,
  normalizeWalletAnalyticsRequest,
} from "./request";
import type {
  AnalyticsTrade,
  FundingFact,
  WalletAnalyticsDeps,
  WalletAnalyticsRequest,
  WalletAnalyticsResponse,
  WalletAnalyticsResult,
} from "./types";

const DISCLAIMER =
  "Read-only analysis. No wallet, no signing, no trading, no automated exits.";

function engineMeta(): EngineMeta {
  return {
    contractVersion: "1.1.0",
    quoteKind: "dbc",
    disclaimer: DISCLAIMER,
    fakeMoney: true,
    wallet: false,
    transactions: false,
  };
}

function fail<T>(
  code: "holders-unavailable",
  message: string,
  field?: string,
): WalletAnalyticsResult<T> {
  return {
    ok: false,
    error: field ? { code, message, field } : { code, message },
  };
}

function recentTrades(
  tape: TapeTrade[],
  wallet: string,
  tradeLimit: number,
  symbol: string,
): AnalyticsTrade[] {
  return tape
    .filter((trade) => trade.wallet === wallet)
    .slice(-tradeLimit)
    .map((trade) => ({
      id: trade.id,
      txHash: trade.txHash,
      side: trade.side,
      timestampUnix: trade.timestampUnix,
      tokenAmount: trade.tokenAmount,
      quoteAmount: trade.quoteAmount,
      explanation: explainAnalyticsTrade(
        trade.side,
        trade.tokenAmount,
        trade.quoteAmount,
        symbol,
      ),
    }));
}

export async function loadWalletAnalytics(
  req: WalletAnalyticsRequest,
  deps: WalletAnalyticsDeps = {},
): Promise<WalletAnalyticsResult<WalletAnalyticsResponse>> {
  const normalized = normalizeWalletAnalyticsRequest(req);
  if (!normalized.ok) {
    return normalized;
  }

  const loadMarket = deps.loadMarket ?? loadAnalyticsMarket;
  const market = await loadMarket(normalized.value.address);
  if (!market.ok) {
    return market;
  }

  let wallets = normalized.value.wallets;
  if (!wallets) {
    if (market.value.holdersFreshness.status === "unknown") {
      return fail(
        "holders-unavailable",
        "Top-holder wallet analytics needs a holder snapshot.",
        "wallets",
      );
    }
    wallets = market.value.holders
      .slice(0, DEFAULT_TOP_HOLDERS)
      .map((row) => row.owner);
    if (wallets.length === 0) {
      return fail(
        "holders-unavailable",
        "Top-holder wallet analytics needs a holder snapshot.",
        "wallets",
      );
    }
  }

  const tapeLoad = await (deps.loadTape ?? loadMarketTape)(market.value.tapeMarket);
  const history = deps.history ?? createHistoryClient();
  const funding = new Map<string, FundingFact>();

  const rows = [];
  for (const wallet of wallets) {
    const trades = recentTrades(
      tapeLoad.trades,
      wallet,
      normalized.value.tradeLimit,
      market.value.symbol,
    );
    const sells = largeSells(
      tapeLoad.trades.filter((trade) => trade.wallet === wallet),
      normalized.value.largeSellSol,
    );
    const linked = new Set(wallets.filter((peer) => peer !== wallet));
    const solFlows = [];
    for (const sell of sells) {
      solFlows.push(
        await traceSellFlow({
          seller: wallet,
          sell,
          hopLimit: normalized.value.hopLimit,
          history,
          tape: tapeLoad.trades,
          linkedWallets: linked,
        }),
      );
    }

    const fundTargets = new Set<string>([wallet, ...wallets]);
    for (const flow of solFlows) {
      for (const hop of flow.hops) {
        if (hop.hop === 1) fundTargets.add(hop.to);
      }
    }
    for (const target of fundTargets) {
      if (!funding.has(target)) {
        funding.set(target, await history.firstFunding(target));
      }
    }

    rows.push({
      wallet,
      trades,
      solFlows,
      suspectedLinks: suspectedLinksForWallet({
        wallet,
        symbol: market.value.symbol,
        flows: solFlows,
        tape: tapeLoad.trades,
        funding,
        peerWallets: [...fundTargets],
      }),
    });
  }

  return {
    ok: true,
    value: {
      engine: engineMeta(),
      mint: market.value.mint,
      inputKind: market.value.inputKind,
      poolAddress: market.value.poolAddress,
      heliusUsed: history.heliusUsed,
      wallets: rows,
    },
  };
}
