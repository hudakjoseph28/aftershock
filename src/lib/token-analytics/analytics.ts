import { atomsToUi } from "@/lib/live-token/amounts";
import type {
  DrydockResult,
  EngineMeta,
  LiveHolder,
  PriceImpact,
} from "@/lib/live-token/contract";
import { LIVE_TOKEN_ENGINE } from "@/lib/live-token/engine";
import { fail, ok } from "@/lib/live-token/errors";
import { drydockEngine } from "@/lib/drydock/engine";
import {
  DEFAULT_ANALYTICS_WALLET_LIMIT,
  DEFAULT_TOP_HOLDER_LIMIT,
  MAX_ANALYTICS_WALLET_LIMIT,
  MAX_TOP_HOLDER_LIMIT,
  WALLET_WATCH_DISCLAIMER,
} from "@/lib/market-tape/constants";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { loadMarketContext, readWalletBag } from "@/lib/market-tape/market";
import { asDecimal, asNumber, clampInt } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { computeWalletFlow, type WalletFlow } from "./pnl";
import {
  excludedRowsFromInventory,
  sellableHolders,
} from "@/lib/live-token/exclusions";
import type { ExcludedHolder, ExclusionKind } from "@/lib/live-token/contract";
import {
  applySellLikelihoodFields,
  loadSellLikelihoodForMarket,
  type SellLikelihoodFields,
} from "@/lib/sell-likelihood";

export interface TokenAnalyticsRequest {
  mint: string;
  topHolderLimit?: number;
  walletLimit?: number;
}

export interface VolumeBreakdown {
  buyCount: number;
  sellCount: number;
  buyTokenAmount: string;
  sellTokenAmount: string;
  buyQuote: string;
  sellQuote: string;
}

export interface HolderSellImpact {
  owner: string;
  label?: string;
  tokenAmount: string;
  supplyShareBps: number;
  quoteOut: string | null;
  feeQuote: string | null;
  quoteMethod?: string;
  priceImpact: PriceImpact | null;
  status: "quoted" | "unknown";
  reason?: string;
}

export interface TokenAnalyticsResponse {
  engine: EngineMeta;
  mint: string;
  inputKind?: string;
  quoteMethod?: string;
  poolAddress: string;
  supply: string;
  priceQuote: string;
  excludedInventory: Array<{
    owner: string;
    reason?: string;
    label?: string;
    tokenAmount: string;
    supplyShareBps: number;
  }>;
  excluded?: ExcludedHolder[];
  volume: VolumeBreakdown;
  wallets: WalletFlow[];
  topHolders: Array<
    {
      wallet: string;
      amount: string;
      supplyShareBps: number;
      label: string | null;
      isPoolInventory: boolean;
      exclusionKind?: ExclusionKind | null;
      excludedFromSellImpact?: boolean;
    } & Partial<SellLikelihoodFields>
  >;
  topHolderSells: HolderSellImpact[];
  tapeTradeCount: number;
  tapePools: string[];
  freshness: {
    tape: { status: string; fetchedAtUnix: number | null; source?: string; reason?: string };
    holders: { status: string; fetchedAtUnix: number | null; source?: string; reason?: string };
  };
}

function engineMeta(): EngineMeta {
  return { ...LIVE_TOKEN_ENGINE, disclaimer: WALLET_WATCH_DISCLAIMER };
}

function volumeOf(trades: TapeTrade[]): VolumeBreakdown {
  let buyCount = 0;
  let sellCount = 0;
  let buyTokens = 0;
  let sellTokens = 0;
  let buyQuote = 0;
  let sellQuote = 0;
  for (const trade of trades) {
    if (trade.side === "buy") {
      buyCount += 1;
      buyTokens += asNumber(trade.tokenAmount);
      buyQuote += asNumber(trade.quoteAmount);
    } else {
      sellCount += 1;
      sellTokens += asNumber(trade.tokenAmount);
      sellQuote += asNumber(trade.quoteAmount);
    }
  }
  return {
    buyCount,
    sellCount,
    buyTokenAmount: asDecimal(buyTokens),
    sellTokenAmount: asDecimal(sellTokens),
    buyQuote: asDecimal(buyQuote),
    sellQuote: asDecimal(sellQuote),
  };
}

function rankedHolders(
  holders: LiveHolder[],
  inventory: LiveHolder[],
): LiveHolder[] {
  return [...holders, ...inventory].sort(
    (a, b) => b.supplyShareBps - a.supplyShareBps,
  );
}

export async function loadTokenAnalytics(
  req: TokenAnalyticsRequest,
): Promise<DrydockResult<TokenAnalyticsResponse>> {
  if (!req.mint?.trim()) {
    return fail("invalid-request", "mint is required", "mint");
  }
  const context = await loadMarketContext(req.mint.trim());
  if (!context.ok) {
    return context;
  }
  const tape = await loadMarketTape(context.value.market);
  const supply = atomsToUi(
    context.value.pool.supplyAtoms,
    context.value.pool.decimals,
  );
  const topHolderLimit = clampInt(
    req.topHolderLimit,
    DEFAULT_TOP_HOLDER_LIMIT,
    1,
    MAX_TOP_HOLDER_LIMIT,
  );
  const walletLimit = clampInt(
    req.walletLimit,
    DEFAULT_ANALYTICS_WALLET_LIMIT,
    1,
    MAX_ANALYTICS_WALLET_LIMIT,
  );

  const holders = sellableHolders(context.value.holders.holders);
  const ranked = rankedHolders(holders, context.value.holders.inventory);
  const excluded = excludedRowsFromInventory(context.value.holders.inventory);
  let holderSignals = new Map<string, SellLikelihoodFields>();
  try {
    holderSignals = await loadSellLikelihoodForMarket({
      market: context.value.market,
      priceQuote: context.value.pool.pool.price,
      holders: context.value.holders.holders,
      decimals: context.value.pool.decimals,
    });
  } catch {
    holderSignals = new Map();
  }
  const tapeWallets = new Map<string, TapeTrade[]>();
  for (const trade of tape.trades) {
    const list = tapeWallets.get(trade.wallet) ?? [];
    list.push(trade);
    tapeWallets.set(trade.wallet, list);
  }

  const rankedWallets = [...tapeWallets.entries()]
    .map(([wallet, trades]) => ({
      wallet,
      trades,
      quote: trades.reduce((sum, trade) => sum + asNumber(trade.quoteAmount), 0),
    }))
    .sort((a, b) => b.quote - a.quote);

  const selected = new Map<string, TapeTrade[]>();
  for (const holder of holders.slice(0, topHolderLimit)) {
    selected.set(holder.owner, tapeWallets.get(holder.owner) ?? []);
  }
  for (const row of rankedWallets) {
    if (selected.size >= walletLimit) break;
    if (!selected.has(row.wallet)) {
      selected.set(row.wallet, row.trades);
    }
  }

  const wallets: WalletFlow[] = [];
  for (const [wallet, trades] of selected) {
    const holder =
      holders.find((row) => row.owner === wallet) ??
      (await readWalletBag(
        wallet,
        context.value.market.mint,
        context.value.pool.decimals,
        context.value.pool.supplyAtoms,
      ));
    wallets.push(
      computeWalletFlow(
        wallet,
        trades,
        holder?.amount ?? null,
        context.value.pool.pool.price,
      ),
    );
  }

  const topHolderSells: HolderSellImpact[] = [];
  for (const holder of holders.slice(0, topHolderLimit)) {
    if (asNumber(holder.amount) <= 0) {
      topHolderSells.push({
        owner: holder.owner,
        label: holder.label,
        tokenAmount: holder.amount,
        supplyShareBps: holder.supplyShareBps,
        quoteOut: "0",
        feeQuote: "0",
        priceImpact: null,
        status: "quoted",
      });
      continue;
    }
    const quoted = await drydockEngine.quoteTrade({
      mode: "live",
      liveAddress: context.value.market.mint,
      side: "sell",
      amountBase: holder.amount,
    });
    if (!quoted.ok) {
      topHolderSells.push({
        owner: holder.owner,
        label: holder.label,
        tokenAmount: holder.amount,
        supplyShareBps: holder.supplyShareBps,
        quoteOut: null,
        feeQuote: null,
        priceImpact: null,
        status: "unknown",
        reason: quoted.error.message,
      });
      continue;
    }
    topHolderSells.push({
      owner: holder.owner,
      label: holder.label,
      tokenAmount: holder.amount,
      supplyShareBps: holder.supplyShareBps,
      quoteOut: quoted.value.amountOut,
      feeQuote: quoted.value.feeQuote,
      quoteMethod: quoted.value.quoteMethod ?? context.value.market.quoteMethod,
      priceImpact: quoted.value.priceImpact,
      status: "quoted",
    });
  }

  return ok({
    engine: engineMeta(),
    mint: context.value.market.mint,
    inputKind: context.value.market.inputKind,
    quoteMethod: context.value.market.quoteMethod,
    poolAddress: context.value.market.activePoolAddress,
    supply,
    priceQuote: context.value.pool.pool.price,
    excludedInventory: context.value.holders.inventory.map((row) => ({
      owner: row.owner,
      reason: row.exclusionReason ?? row.exclusionKind ?? row.label,
      label: row.label,
      tokenAmount: row.amount,
      supplyShareBps: row.supplyShareBps,
    })),
    excluded,
    volume: volumeOf(tape.trades),
    wallets,
    topHolders: ranked.slice(0, topHolderLimit).map((holder) => {
      const excludedRow = holder.excludedFromSellImpact === true;
      const base = {
        wallet: holder.owner,
        amount: holder.amount,
        supplyShareBps: holder.supplyShareBps,
        label: holder.label ?? null,
        isPoolInventory: holder.isPoolInventory,
        exclusionKind: holder.exclusionKind ?? null,
        excludedFromSellImpact: excludedRow,
      };
      if (excludedRow) {
        return {
          ...base,
          sellLikelihood: null,
          sellLikelihoodReasons: [],
        };
      }
      return applySellLikelihoodFields(base, holderSignals.get(holder.owner));
    }),
    topHolderSells,
    tapeTradeCount: tape.trades.length,
    tapePools: tape.poolAddresses,
    freshness: {
      tape: tape.freshness,
      holders: context.value.holders.freshness,
    },
  });
}
