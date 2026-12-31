import { WRAPPED_SOL_MINT } from "@/lib/live-token/constants";
import type { LiveHolder, SuspectedBundle } from "@/lib/live-token/contract";
import { loadSuspectedBundles } from "@/lib/live-token/bundles";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import type { TapeLoad, TapeTrade } from "@/lib/market-tape/types";
import { classifyFunding } from "@/lib/wallet-confidence/funding";
import { heliusConfigured } from "@/lib/wallet-analytics/helius";
import { estimateCostBasis } from "./cost-basis";
import { detectLinkedClusters } from "./clusters";
import { toFundingSource } from "./funding";
import { heliusWalletMintTrades, mergeTapeTrades } from "./helius-tape";
import { scoreSellLikelihood } from "./score";
import { observedSellHistory } from "./sell-history";
import type { HolderSignalInput, SellLikelihoodFields } from "./types";

const FUNDING_CONCURRENCY = 4;
const HELIUS_HOLDER_LIMIT = 10;

export interface SellLikelihoodContext {
  mint: string;
  symbol?: string;
  priceQuote: string | null;
  quoteAsset: string;
  creator?: string;
  holders: HolderSignalInput[];
  tape: TapeLoad;
  bundles: SuspectedBundle[];
  bundlesKnown: boolean;
  skipFunding?: boolean;
}

export function quoteAssetOf(market: {
  quoteMint?: string;
  quoteSymbol?: string;
}): string {
  if (!market.quoteMint || market.quoteMint === WRAPPED_SOL_MINT) {
    return "SOL";
  }
  return market.quoteSymbol?.trim() || "SOL";
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await worker(items[index]!);
    }
  }
  const runners = Array.from(
    { length: Math.min(concurrency, Math.max(items.length, 1)) },
    () => run(),
  );
  await Promise.all(runners);
  return out;
}

function walletTrades(trades: TapeTrade[], wallet: string): TapeTrade[] {
  return trades
    .filter((trade) => trade.wallet === wallet)
    .sort((a, b) => a.timestampUnix - b.timestampUnix);
}

export async function buildSellLikelihoodSignals(
  context: SellLikelihoodContext,
): Promise<Map<string, SellLikelihoodFields>> {
  const wallets = context.holders.map((row) => row.wallet);
  const topHolders = new Set(wallets.slice(0, 10));
  const mintBuyers = new Set(
    context.tape.trades
      .filter((trade) => trade.side === "buy")
      .map((trade) => trade.wallet),
  );

  const tapeKnown = context.tape.freshness.status !== "unknown";
  let trades = context.tape.trades;
  if (heliusConfigured()) {
    const extras = await mapPool(
      wallets.slice(0, HELIUS_HOLDER_LIMIT),
      2,
      (wallet) => heliusWalletMintTrades(wallet, context.mint),
    );
    for (const extra of extras) {
      if (extra?.length) trades = mergeTapeTrades(trades, extra);
    }
  }
  const historyKnown = tapeKnown || trades.length > 0;

  const fundingInputs = context.skipFunding
    ? wallets.map(() => ({ status: "unknown" as const }))
    : await mapPool(wallets, FUNDING_CONCURRENCY, (wallet) =>
        classifyFunding({
          wallet,
          creator: context.creator,
          topHolders,
          mintBuyers,
        }),
      );
  const fundingByWallet = new Map<string, ReturnType<typeof toFundingSource>>();
  const funderByWallet = new Map<string, string | null>();
  let fundingKnown = false;
  wallets.forEach((wallet, index) => {
    const source = toFundingSource(fundingInputs[index]);
    fundingByWallet.set(wallet, source);
    funderByWallet.set(wallet, source.address);
    if (source.status === "known") fundingKnown = true;
  });

  const clusters = detectLinkedClusters({
    wallets,
    fundingByWallet: funderByWallet,
    fundingKnown: fundingKnown || wallets.length === 0,
    trades,
    tapeKnown: historyKnown,
    bundles: context.bundles,
    bundlesKnown: context.bundlesKnown,
    symbol: context.symbol,
  });

  const helius = heliusConfigured();
  const out = new Map<string, SellLikelihoodFields>();
  for (const holder of context.holders) {
    const observed = walletTrades(trades, holder.wallet);
    const cost = estimateCostBasis({
      wallet: holder.wallet,
      tradesOldestFirst: observed,
      remainingBag: holder.amount,
      currentPrice: context.priceQuote,
      quoteAsset: context.quoteAsset,
      tapeKnown: historyKnown,
    });
    const sellHistory = observedSellHistory({
      trades: observed,
      remainingBag: holder.amount,
      tapeKnown: historyKnown,
    });
    const fundingSource =
      fundingByWallet.get(holder.wallet) ?? toFundingSource({ status: "unknown" });
    const linkedClusters = clusters.known
      ? (clusters.byWallet.get(holder.wallet) ?? [])
      : [];
    const scored = scoreSellLikelihood({
      costBasis: cost.costBasis,
      unrealizedPnlMultiple: cost.unrealizedPnlMultiple,
      sellHistory,
      fundingSource,
      linkedClusters: clusters.known ? linkedClusters : null,
      supplyShareBps: holder.supplyShareBps,
      heliusConfigured: helius,
    });
    out.set(holder.wallet, {
      costBasis: cost.costBasis,
      unrealizedPnlMultiple: cost.unrealizedPnlMultiple,
      sellHistory,
      fundingSource,
      linkedClusters,
      sellLikelihood: scored.sellLikelihood,
      sellLikelihoodReasons: scored.sellLikelihoodReasons,
    });
  }
  return out;
}

export function applySellLikelihoodFields<T extends { owner?: string; wallet?: string }>(
  row: T,
  fields: SellLikelihoodFields | undefined,
): T & Partial<SellLikelihoodFields> {
  if (!fields) return row;
  return { ...row, ...fields };
}

export function holderInputsFromLive(holders: LiveHolder[]): HolderSignalInput[] {
  return holders
    .filter(
      (row) =>
        row.isPoolInventory === false && row.excludedFromSellImpact !== true,
    )
    .map((row) => ({
      wallet: row.owner,
      amount: row.amount,
      supplyShareBps: row.supplyShareBps,
    }));
}

export async function loadSellLikelihoodForMarket(args: {
  market: ResolvedLiveMarket;
  priceQuote: string | null;
  holders: LiveHolder[];
  bundles?: SuspectedBundle[];
  bundlesKnown?: boolean;
  decimals?: number;
}): Promise<Map<string, SellLikelihoodFields>> {
  const tape = await loadMarketTape(args.market);
  let bundles = args.bundles ?? [];
  let bundlesKnown = args.bundlesKnown ?? false;
  if (args.bundles === undefined) {
    try {
      bundles = await loadSuspectedBundles(
        args.market,
        [],
        args.market.creator,
        args.decimals ?? 6,
      );
      bundlesKnown = true;
    } catch {
      bundlesKnown = false;
    }
  }
  return buildSellLikelihoodSignals({
    mint: args.market.mint,
    symbol: args.market.symbol,
    priceQuote: args.priceQuote,
    quoteAsset: quoteAssetOf(args.market),
    creator: args.market.creator,
    holders: holderInputsFromLive(args.holders),
    tape,
    bundles,
    bundlesKnown,
  });
}
