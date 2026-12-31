import { atomsToUi } from "@/lib/live-token/amounts";
import { isContractAddress } from "@/lib/live-token/address";
import type { DrydockResult, EngineMeta } from "@/lib/live-token/contract";
import { LIVE_TOKEN_ENGINE } from "@/lib/live-token/engine";
import { fail, ok } from "@/lib/live-token/errors";
import {
  DEFAULT_TRADE_LIMIT_PER_WALLET,
  MAX_TRADE_LIMIT_PER_WALLET,
  MAX_WATCH_WALLETS,
  WALLET_WATCH_DISCLAIMER,
} from "@/lib/market-tape/constants";
import {
  decodeCursor,
  encodeCursor,
  isAfterCursor,
} from "@/lib/market-tape/cursor";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { loadMarketContext, readWalletBag } from "@/lib/market-tape/market";
import { clampInt } from "@/lib/market-tape/numbers";
import type { TapeTrade, TradeEffectDefaults } from "@/lib/market-tape/types";
import { documentedEffectDefaults, measureTradeEffects } from "./effects";
import { explainTrade, supplyShareFromAmount } from "./explain";
import { reconstructRemainingBags } from "./remaining";

export interface WalletWatchRequest {
  mint: string;
  wallets: string[];
  followOnWindowSeconds?: number;
  tradeLimit?: number;
}

export interface WalletWatchPollRequest extends WalletWatchRequest {
  cursor?: string;
  sinceUnix?: number;
}

export interface WatchedTrade {
  id: string;
  txHash: string;
  wallet: string;
  side: "buy" | "sell";
  timestampUnix: number;
  poolAddress: string;
  tokenAmount: string;
  quoteAmount: string;
  supplyShareBps: number;
  priceQuote: string;
  priceImpactBps: number;
  remainingBag: string | null;
  remainingBagStatus: "reconstructed" | "unknown";
  effects: ReturnType<typeof measureTradeEffects>;
  explanation: string;
}

export interface WatchedWallet {
  wallet: string;
  remainingBag: string | null;
  remainingBagShareBps: number | null;
  trades: WatchedTrade[];
}

export interface WalletWatchResponse {
  engine: EngineMeta;
  mint: string;
  inputKind?: string;
  quoteMethod?: string;
  poolAddress: string;
  supply: string;
  priceQuote: string;
  defaults: TradeEffectDefaults;
  tapeTradeCount: number;
  tapePools: string[];
  wallets: WatchedWallet[];
  cursor: string;
  freshness: {
    tape: { status: string; fetchedAtUnix: number | null; source?: string; reason?: string };
    holders: { status: string; fetchedAtUnix: number | null; source?: string; reason?: string };
  };
}

export interface WalletWatchPollResponse extends WalletWatchResponse {
  changed: boolean;
  newTradeCount: number;
}

function engineMeta(): EngineMeta {
  return { ...LIVE_TOKEN_ENGINE, disclaimer: WALLET_WATCH_DISCLAIMER };
}

function normalizeWallets(wallets: unknown): DrydockResult<string[]> {
  if (!Array.isArray(wallets) || wallets.length === 0) {
    return fail("invalid-request", "wallets must be a non-empty list", "wallets");
  }
  if (wallets.length > MAX_WATCH_WALLETS) {
    return fail(
      "invalid-request",
      `At most ${MAX_WATCH_WALLETS} wallets can be watched in one request.`,
      "wallets",
    );
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of wallets) {
    if (typeof raw !== "string" || !isContractAddress(raw.trim())) {
      return fail("invalid-request", "Each wallet must be a Solana address.", "wallets");
    }
    const wallet = raw.trim();
    if (!seen.has(wallet)) {
      seen.add(wallet);
      out.push(wallet);
    }
  }
  return ok(out);
}

function latestCursor(trades: TapeTrade[]): string {
  const last = trades.at(-1);
  if (!last) {
    return encodeCursor({
      timestampUnix: Math.floor(Date.now() / 1000),
      txHash: "none",
      id: "none",
    });
  }
  return encodeCursor({
    timestampUnix: last.timestampUnix,
    txHash: last.txHash,
    id: last.id,
  });
}

async function buildWatch(
  req: WalletWatchRequest,
  filter?: { cursor?: string; sinceUnix?: number },
): Promise<DrydockResult<WalletWatchPollResponse>> {
  if (!req.mint?.trim()) {
    return fail("invalid-request", "mint is required", "mint");
  }
  const wallets = normalizeWallets(req.wallets);
  if (!wallets.ok) {
    return wallets;
  }
  const context = await loadMarketContext(req.mint.trim());
  if (!context.ok) {
    return context;
  }

  const defaults = documentedEffectDefaults({
    followOnWindowSeconds: req.followOnWindowSeconds,
  });
  const tradeLimit = clampInt(
    req.tradeLimit,
    DEFAULT_TRADE_LIMIT_PER_WALLET,
    1,
    MAX_TRADE_LIMIT_PER_WALLET,
  );
  const tape = await loadMarketTape(context.value.market);
  const supply = atomsToUi(
    context.value.pool.supplyAtoms,
    context.value.pool.decimals,
  );
  const cursor = decodeCursor(filter?.cursor);
  if (filter?.cursor && !cursor) {
    return fail("invalid-request", "cursor is not a wallet-watch cursor.", "cursor");
  }
  const sinceUnix =
    typeof filter?.sinceUnix === "number" && Number.isFinite(filter.sinceUnix)
      ? Math.floor(filter.sinceUnix)
      : null;

  const watched: WatchedWallet[] = [];
  let newTradeCount = 0;
  for (const wallet of wallets.value) {
    const holder =
      context.value.holders.holders.find((row) => row.owner === wallet) ??
      (await readWalletBag(
        wallet,
        context.value.market.mint,
        context.value.pool.decimals,
        context.value.pool.supplyAtoms,
      ));
    const remainingBag = holder?.amount ?? null;
    const walletTape = tape.trades.filter((trade) => trade.wallet === wallet);
    const remaining = reconstructRemainingBags(remainingBag, walletTape);
    const selected = walletTape
      .filter((trade) => {
        if (cursor && !isAfterCursor(trade, cursor)) return false;
        if (sinceUnix !== null && trade.timestampUnix <= sinceUnix) return false;
        return true;
      })
      .slice(-tradeLimit);
    newTradeCount += selected.length;
    const trades: WatchedTrade[] = selected.map((trade) => {
      const effects = measureTradeEffects(trade, tape.trades, defaults, supply);
      const bag = remaining.get(trade.id) ?? { amount: null, status: "unknown" as const };
      const share = supplyShareFromAmount(trade.tokenAmount, supply);
      return {
        id: trade.id,
        txHash: trade.txHash,
        wallet,
        side: trade.side,
        timestampUnix: trade.timestampUnix,
        poolAddress: trade.poolAddress,
        tokenAmount: trade.tokenAmount,
        quoteAmount: trade.quoteAmount,
        supplyShareBps: share,
        priceQuote: trade.priceQuote,
        priceImpactBps: effects.impactBps,
        remainingBag: bag.amount,
        remainingBagStatus: bag.status,
        effects,
        explanation: explainTrade(trade, effects, share, bag.amount),
      };
    });
    watched.push({
      wallet,
      remainingBag,
      remainingBagShareBps: holder?.supplyShareBps ?? null,
      trades,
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
    defaults,
    tapeTradeCount: tape.trades.length,
    tapePools: tape.poolAddresses,
    wallets: watched,
    cursor: latestCursor(tape.trades),
    changed: newTradeCount > 0,
    newTradeCount,
    freshness: {
      tape: tape.freshness,
      holders: context.value.holders.freshness,
    },
  });
}

export async function watchWallets(
  req: WalletWatchRequest,
): Promise<DrydockResult<WalletWatchResponse>> {
  const result = await buildWatch(req);
  if (!result.ok) {
    return result;
  }
  const { changed, newTradeCount, ...value } = result.value;
  void changed;
  void newTradeCount;
  return ok(value);
}

export async function pollWalletWatch(
  req: WalletWatchPollRequest,
): Promise<DrydockResult<WalletWatchPollResponse>> {
  return buildWatch(req, { cursor: req.cursor, sinceUnix: req.sinceUnix });
}
