import type { EngineMeta } from "@/lib/live-token/contract";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { readCache, readFreshCache, writeCache } from "@/lib/live-token/cache";
import type { LiveHolder } from "@/lib/live-token/contract";
import {
  ROUTE_BUDGET_MS,
  mapWithConcurrency,
  startDeadline,
  withDeadline,
} from "@/lib/engine/deadline";

const WALLET_CACHE_MS = 5 * 60_000;
import type { TapeLoad, TapeTrade } from "@/lib/market-tape/types";
import { explainAnalyticsTrade } from "./explain";
import { largeSells, traceSellFlow } from "./flow";
import { createHistoryClient } from "./history";
import { suspectedLinksForWallet } from "./links";
import { loadAnalyticsMarket } from "./market";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { loadHolders } from "@/lib/live-token/holders";
import { mintInfo } from "@/lib/live-token/pool";
import { sellableHolders } from "@/lib/live-token/exclusions";
import type { AnalyticsMarket, WalletAnalyticsResult as AnalyticsResult } from "./types";

async function loadAnalyticsMarketLight(
  address: string,
): Promise<AnalyticsResult<AnalyticsMarket>> {
  const trimmed = address.trim();
  if (!trimmed) return loadAnalyticsMarket(address);
  const resolved = await resolveLiveAddress(trimmed);
  if (!resolved.ok) return loadAnalyticsMarket(address);
  const market = resolved.value;
  const inputKind =
    market.inputKind === "pair" || market.inputKind === "dbc-pool"
      ? market.inputKind
      : "mint";
  return {
    ok: true,
    value: {
      inputAddress: trimmed,
      inputKind,
      mint: market.mint,
      poolAddress: market.activePoolAddress,
      symbol: market.symbol?.trim() || "tokens",
      decimals: market.decimals ?? 0,
      supplyAtoms: BigInt(0),
      holders: [],
      holdersFreshness: { status: "unknown", fetchedAtUnix: null },
      tapeMarket: market,
    },
  };
}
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
    contractVersion: "1.2.0",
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

  const deadline = startDeadline(ROUTE_BUDGET_MS);
  const requestedWallets = normalized.value.wallets;
  // When the caller names the wallets, analytics does not need the holder
  // snapshot, so skip the slow launch/holder reads in the market context.
  // Resolve-only market lookup: the full context also loads launch evidence
  // and holders, which could run past the route budget. Top holders come from
  // the cached holder snapshot when the caller does not name wallets.
  const loadMarket = deps.loadMarket ?? loadAnalyticsMarketLight;
  let market = await withDeadline(
    loadMarket(normalized.value.address),
    deadline.remainingMs(),
    null,
  );
  if (!market) {
    return fail(
      "holders-unavailable",
      "Market lookup ran out of time. Try again in a moment.",
      "address",
    );
  }
  if (!market.ok) {
    return market;
  }

  let wallets = normalized.value.wallets;
  if (!wallets && !deps.loadMarket) {
    const cachedHolders =
      readCache<{ holders: LiveHolder[] }>(
        `holders:v3:${market.value.mint}`,
        24 * 60 * 60_000,
      ) ??
      readCache<{ holders: LiveHolder[] }>(
        `holders:v2:${market.value.mint}`,
        24 * 60 * 60_000,
      );
    const cached = (cachedHolders?.value.holders ?? []).filter(
      (row) => row.isPoolInventory === false && row.excludedFromSellImpact !== true,
    );
    if (cached.length > 0) {
      wallets = cached.slice(0, DEFAULT_TOP_HOLDERS).map((row) => row.owner);
    } else {
      const resolved = await withDeadline(
        resolveLiveAddress(normalized.value.address),
        deadline.remainingMs(),
        null,
      );
      if (resolved?.ok) {
        try {
          const info = await mintInfo(resolved.value.mint);
          const loaded = await withDeadline(
            loadHolders(resolved.value, info.decimals, info.supply),
            deadline.remainingMs(),
            null,
          );
          const sellable = sellableHolders(loaded?.holders ?? []);
          if (sellable.length > 0) {
            wallets = sellable
              .slice(0, DEFAULT_TOP_HOLDERS)
              .map((row) => row.owner);
          }
        } catch {
          // Fall through to the full market context.
        }
      }
      if (!wallets) {
        const loaded = await withDeadline(
          loadAnalyticsMarket(normalized.value.address),
          deadline.remainingMs(),
          null,
        );
        if (loaded?.ok) {
          market = loaded;
        }
      }
    }
  }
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
  const walletList = wallets;

  const tapeResult = await withDeadline(
    (deps.loadTape ?? loadMarketTape)(market.value.tapeMarket),
    Math.min(6_000, deadline.remainingMs()),
    null,
  );
  let partial = !tapeResult;
  const tapeLoad: TapeLoad =
    tapeResult ??
    ({
      trades: [],
      poolAddresses: [],
      freshness: { status: "unknown" },
    } as unknown as TapeLoad);
  const history = deps.history ?? createHistoryClient();
  const funding = new Map<string, FundingFact>();
  const callMs = () => Math.min(4_000, deadline.remainingMs());

  type Flow = Awaited<ReturnType<typeof traceSellFlow>>;
  const unknownFlow = (sell: TapeTrade): Flow =>
    ({
      fromSellTx: sell.txHash,
      hops: [],
      traceStatus: "unknown",
      recipientBoughtBack: null,
      linkedWalletBoughtBack: null,
      buybackEvidence: [],
    }) as Flow;
  const unknownFunding = (wallet: string): FundingFact => ({
    wallet,
    funder: null,
    txHash: null,
    solAmount: null,
    status: "unknown",
  });

  // Per-wallet evidence in parallel, bounded by the route deadline.
  const perWallet = await mapWithConcurrency(
    walletList.map((wallet) => async () => {
      const sells = largeSells(
        tapeLoad.trades.filter((trade) => trade.wallet === wallet),
        normalized.value.largeSellSol,
      );
      const linked = new Set(walletList.filter((peer) => peer !== wallet));
      const flows = await Promise.all(
        sells.map(async (sell) => {
          const cached = readFreshCache<Flow>(
            `analytics-flow:${wallet}:${sell.txHash}`,
            WALLET_CACHE_MS,
          );
          if (cached) return cached.value;
          const flow = await withDeadline(
            traceSellFlow({
              seller: wallet,
              sell,
              hopLimit: normalized.value.hopLimit,
              history,
              tape: tapeLoad.trades,
              linkedWallets: linked,
            }),
            callMs(),
            null,
          );
          if (flow && flow.traceStatus !== "unknown") {
            writeCache(`analytics-flow:${wallet}:${sell.txHash}`, flow, "wallet-analytics");
          }
          return flow ?? unknownFlow(sell);
        }),
      );
      return { wallet, sells, flows };
    }),
    4,
    deadline,
  );

  const fundTargets = new Set<string>(walletList);
  for (const entry of perWallet) {
    if (!entry) continue;
    for (const flow of entry.flows) {
      for (const hop of flow.hops) {
        if (hop.hop === 1) fundTargets.add(hop.to);
      }
    }
  }
  await mapWithConcurrency(
    [...fundTargets].map((target) => async () => {
      const cached = readFreshCache<FundingFact>(
        `analytics-funding:${target}`,
        WALLET_CACHE_MS,
      );
      if (cached) {
        funding.set(target, cached.value);
        return;
      }
      const fact = await withDeadline(
        history.firstFunding(target),
        callMs(),
        null,
      );
      if (fact && fact.status === "known") {
        writeCache(`analytics-funding:${target}`, fact, "wallet-analytics");
      }
      if (!fact || fact.status !== "known") partial = true;
      funding.set(target, fact ?? unknownFunding(target));
    }),
    4,
    deadline,
  );
  for (const target of fundTargets) {
    if (!funding.has(target)) {
      funding.set(target, unknownFunding(target));
      partial = true;
    }
  }

  const rows = walletList.map((wallet, index) => {
    const entry = perWallet[index];
    if (!entry) partial = true;
    const solFlows = entry?.flows ?? [];
    if (solFlows.some((flow) => flow.traceStatus === "unknown")) partial = true;
    const trades = recentTrades(
      tapeLoad.trades,
      wallet,
      normalized.value.tradeLimit,
      market.value.symbol,
    );
    const targets = new Set<string>([wallet, ...walletList]);
    for (const flow of solFlows) {
      for (const hop of flow.hops) {
        if (hop.hop === 1) targets.add(hop.to);
      }
    }
    return {
      wallet,
      trades,
      solFlows,
      suspectedLinks: suspectedLinksForWallet({
        wallet,
        symbol: market.value.symbol,
        flows: solFlows,
        tape: tapeLoad.trades,
        funding,
        peerWallets: [...targets],
      }),
    };
  });

  console.info(
    `[timing] wallet-analytics ${normalized.value.address} ${Date.now() - deadline.startedAt}ms partial=${partial}`,
  );
  return {
    ok: true,
    value: {
      engine: engineMeta(),
      mint: market.value.mint,
      inputKind: market.value.inputKind,
      poolAddress: market.value.poolAddress,
      heliusUsed: history.heliusUsed,
      wallets: rows,
      partial,
    },
  };
}
