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
import {
  loadMarketContext,
  readWalletBag,
  type MarketContext,
} from "@/lib/market-tape/market";
import { mapWithConcurrency, startDeadline } from "@/lib/engine/deadline";
import { asDecimal, asNumber, clampInt } from "@/lib/market-tape/numbers";
import type { TapeLoad, TapeTrade } from "@/lib/market-tape/types";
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
  partial?: boolean;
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

export const TOKEN_ANALYTICS_BUDGET_MS = 45_000;
const TIMED_OUT = Symbol("token-analytics-timeout");
const TIMEOUT_REASON = "Public data took too long. Try again for the remaining analytics.";

async function waitUntil<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), Math.max(0, ms));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function loadTokenAnalytics(
  req: TokenAnalyticsRequest,
  budgetMs = TOKEN_ANALYTICS_BUDGET_MS,
): Promise<DrydockResult<TokenAnalyticsResponse>> {
  if (!req.mint?.trim()) {
    return fail("invalid-request", "mint is required", "mint");
  }
  const deadline = startDeadline(budgetMs);
  let partial = false;
  let earlyContext: MarketContext | undefined;
  const contextPromise = loadMarketContext(req.mint.trim(), (available) => {
    earlyContext = available;
  });
  let loaded = await waitUntil(contextPromise, Math.min(25_000, budgetMs * 0.6));
  if (loaded === TIMED_OUT && !earlyContext) {
    loaded = await waitUntil(contextPromise, deadline.remainingMs());
  }
  if (loaded !== TIMED_OUT && !loaded.ok) {
    return loaded;
  }

  let context: { value: MarketContext };
  if (loaded === TIMED_OUT) {
    if (!earlyContext) {
      return fail(
        "rate-limited",
        "Public market data did not arrive in time. Try again in a moment.",
        "mint",
      );
    }
    context = { value: earlyContext };
    partial = true;
  } else {
    context = { value: loaded.value };
  }
  if (deadline.expired()) partial = true;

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
  let closed = false;
  let tape: TapeLoad = {
    trades: [],
    poolAddresses: [],
    freshness: { status: "unknown", fetchedAtUnix: null, reason: TIMEOUT_REASON },
  };
  let selected = new Map<string, TapeTrade[]>();
  for (const holder of holders.slice(0, topHolderLimit)) {
    selected.set(holder.owner, []);
  }
  const walletAmounts = new Map<string, string | null>();

  const top = holders.slice(0, topHolderLimit);
  const topHolderSells: HolderSellImpact[] = top.map((holder) => {
    const unknown = asNumber(holder.amount) > 0;
    return {
      owner: holder.owner,
      label: holder.label,
      tokenAmount: holder.amount,
      supplyShareBps: holder.supplyShareBps,
      quoteOut: unknown ? null : "0",
      feeQuote: unknown ? null : "0",
      priceImpact: null,
      status: unknown ? "unknown" : "quoted",
      ...(unknown ? { reason: TIMEOUT_REASON } : {}),
    };
  });

  const quotes = mapWithConcurrency(
    top.map((holder, index) => async () => {
      if (closed || asNumber(holder.amount) <= 0) return;
      try {
        const quoted = await drydockEngine.quoteTrade({
          mode: "live",
          liveAddress: context.value.market.mint,
          side: "sell",
          amountBase: holder.amount,
        });
        if (closed) return;
        topHolderSells[index] = {
          owner: holder.owner,
          label: holder.label,
          tokenAmount: holder.amount,
          supplyShareBps: holder.supplyShareBps,
          quoteOut: quoted.ok ? quoted.value.amountOut : null,
          feeQuote: quoted.ok ? quoted.value.feeQuote : null,
          ...(quoted.ok && quoted.value.quoteMethod
            ? { quoteMethod: quoted.value.quoteMethod }
            : quoted.ok
              ? { quoteMethod: context.value.market.quoteMethod }
              : {}),
          priceImpact: quoted.ok ? quoted.value.priceImpact : null,
          status: quoted.ok ? "quoted" : "unknown",
          ...(!quoted.ok ? { reason: quoted.error.message } : {}),
        };
      } catch (error) {
        if (closed) return;
        partial = true;
        topHolderSells[index] = {
          ...topHolderSells[index],
          reason: error instanceof Error ? error.message : TIMEOUT_REASON,
        };
      }
    }),
    2,
    deadline,
  );

  const tradesAndWallets = (async () => {
    let tapeLoaded = false;
    try {
      const fetched = await loadMarketTape(context.value.market);
      if (closed) return;
      tape = fetched;
      tapeLoaded = true;
    } catch {
      if (closed) return;
      partial = true;
      tape = {
        trades: [],
        poolAddresses: [],
        freshness: {
          status: "unknown",
          fetchedAtUnix: null,
          reason: "Trade data could not be read.",
        },
      };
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
    const nextSelected = new Map<string, TapeTrade[]>();
    for (const holder of top) {
      nextSelected.set(holder.owner, tapeWallets.get(holder.owner) ?? []);
    }
    for (const row of rankedWallets) {
      if (nextSelected.size >= walletLimit) break;
      if (!nextSelected.has(row.wallet)) {
        nextSelected.set(row.wallet, row.trades);
      }
    }
    selected = nextSelected;

    // Load the tape first so sell-likelihood can reuse its cached trades.
    const signals = tapeLoaded && !deadline.expired()
      ? loadSellLikelihoodForMarket({
          market: context.value.market,
          priceQuote: context.value.pool.pool.price,
          holders: context.value.holders.holders,
          decimals: context.value.pool.decimals,
        }).then((value) => {
          if (!closed) holderSignals = value;
        }).catch(() => {
          if (!closed) partial = true;
        })
      : Promise.resolve().then(() => {
          partial = true;
        });

    const walletReads = mapWithConcurrency(
      [...selected.keys()].map((wallet) => async () => {
        if (closed) return;
        const holder =
          holders.find((row) => row.owner === wallet) ??
          (await readWalletBag(
            wallet,
            context.value.market.mint,
            context.value.pool.decimals,
            context.value.pool.supplyAtoms,
          ));
        if (!closed) walletAmounts.set(wallet, holder?.amount ?? null);
      }),
      4,
      deadline,
    );
    await Promise.all([signals, walletReads]);
  })().catch(() => {
    if (!closed) partial = true;
  });

  const finished = await waitUntil(
    Promise.all([quotes, tradesAndWallets]),
    deadline.remainingMs(),
  );
  closed = true;
  if (
    finished === TIMED_OUT ||
    [...selected.keys()].some((wallet) => !walletAmounts.has(wallet)) ||
    topHolderSells.some((holder) => holder.reason === TIMEOUT_REASON)
  ) {
    partial = true;
  }

  const wallets: WalletFlow[] = [...selected.entries()].map(([wallet, trades]) =>
    computeWalletFlow(
      wallet,
      trades,
      walletAmounts.get(wallet) ?? null,
      context.value.pool.pool.price,
    ),
  );

  return ok({
    partial,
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
