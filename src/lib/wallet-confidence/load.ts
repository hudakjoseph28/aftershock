import { isContractAddress } from "@/lib/live-token/address";
import { loadSuspectedBundles } from "@/lib/live-token/bundles";
import type { DrydockResult, EngineMeta, LiveHolder } from "@/lib/live-token/contract";
import { fail, ok } from "@/lib/live-token/errors";
import { loadHolders } from "@/lib/live-token/holders";
import { LIVE_TOKEN_ENGINE } from "@/lib/live-token/engine";
import { RUGCHECK_REPORT_BASE } from "@/lib/live-token/constants";
import { fetchJson } from "@/lib/live-token/rpc";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { readWalletBag } from "@/lib/market-tape/market";
import { asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { computeWalletFlow } from "@/lib/token-analytics/pnl";
import { classifyFunding } from "./funding";
import { resolveConfidenceMarket, type ConfidenceInputKind } from "./identity";
import { traceRecycling } from "./recycle";
import { scoreWallet, type ScoredWallet, type WalletFactorInputs } from "./score";
import {
  DEFAULT_CONFIDENCE_WALLETS,
  MAX_CONFIDENCE_WALLETS,
  RECENT_SELL_WINDOW_SECONDS,
  WALLET_CONFIDENCE_DISCLAIMER,
  WALLET_CONFIDENCE_WEIGHTS,
} from "./weights";

export interface WalletConfidenceRequest {
  address?: string;
  mint?: string;
  wallets?: string[] | string;
}

export interface WalletConfidenceResponse {
  engine: EngineMeta;
  mint: string;
  inputKind: ConfidenceInputKind;
  poolAddress: string;
  weights: typeof WALLET_CONFIDENCE_WEIGHTS;
  wallets: ScoredWallet[];
}

export interface ConfidenceSnapshot {
  mint: string;
  inputKind: ConfidenceInputKind;
  poolAddress: string;
  supplyAtoms: bigint;
  decimals: number;
  priceQuote: string | null;
  quoteReserve: number | null;
  holdersKnown: boolean;
  holders: LiveHolder[];
  inventoryOwners: Set<string>;
  creator?: string;
  bundlesKnown: boolean;
  bundleMembers: Set<string>;
  bundleLinks: Map<string, string>;
  tapeKnown: boolean;
  trades: TapeTrade[];
  bags: Map<string, LiveHolder | null>;
}

function engineMeta(): EngineMeta {
  return {
    ...LIVE_TOKEN_ENGINE,
    disclaimer: WALLET_CONFIDENCE_DISCLAIMER,
  };
}

function parseWallets(raw: string[] | string | undefined): string[] | null {
  if (raw === undefined) return [];
  const list = Array.isArray(raw)
    ? raw
    : raw
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
  const unique: string[] = [];
  for (const wallet of list) {
    if (!isContractAddress(wallet)) {
      return null;
    }
    if (!unique.includes(wallet)) unique.push(wallet);
  }
  return unique;
}

function sellable(holders: LiveHolder[]): LiveHolder[] {
  return holders.filter((row) => row.isPoolInventory === false);
}

async function cheapCreator(
  mint: string,
  known?: string,
): Promise<string | undefined> {
  if (known) return known;
  try {
    const response = await fetchJson(`${RUGCHECK_REPORT_BASE}/${mint}/report`, {
      timeoutMs: 8_000,
    });
    const creator = (response.body as { creator?: string } | null)?.creator;
    return creator?.trim() || undefined;
  } catch {
    return undefined;
  }
}

function observedBag(
  remaining: number | null,
  trades: TapeTrade[],
  nowUnix: number,
): { soldShare: number | null; sold24h: number } {
  const cutoff = nowUnix - RECENT_SELL_WINDOW_SECONDS;
  let sold = 0;
  let bought = 0;
  for (const trade of trades) {
    if (trade.timestampUnix < cutoff) continue;
    if (trade.side === "sell") sold += asNumber(trade.tokenAmount);
    else bought += asNumber(trade.tokenAmount);
  }
  if (sold <= 0) {
    return { soldShare: 0, sold24h: 0 };
  }
  if (remaining === null) {
    return { soldShare: null, sold24h: sold };
  }
  const startBag = Math.max(remaining + sold - bought, remaining, sold);
  if (startBag <= 0) {
    return { soldShare: 1, sold24h: sold };
  }
  return { soldShare: Math.min(1, sold / startBag), sold24h: sold };
}

function bundleState(
  wallet: string,
  snapshot: ConfidenceSnapshot,
): WalletFactorInputs["bundleInsiderLinks"] {
  if (!snapshot.bundlesKnown) {
    return { status: "unknown", evidence: "Bundle pass has not completed." };
  }
  if (snapshot.bundleMembers.has(wallet)) {
    return {
      status: "known",
      inCluster: true,
      evidence: "Wallet is in a suspected bundle or insider cluster with evidence.",
    };
  }
  const linked = snapshot.bundleLinks.get(wallet);
  if (linked) {
    return {
      status: "known",
      linkedToClusterWallet: true,
      evidence: `Wallet shares a funding source with suspected bundle wallet ${linked}.`,
    };
  }
  return { status: "known" };
}

export function scoreFromSnapshot(
  wallet: string,
  snapshot: ConfidenceSnapshot,
  extras: {
    funding: WalletFactorInputs["fundingSource"];
    recycling: WalletFactorInputs["recyclingProceeds"];
    nowUnix?: number;
  },
): ScoredWallet {
  const holder =
    snapshot.holders.find((row) => row.owner === wallet) ??
    snapshot.bags.get(wallet) ??
    null;
  const inventory = snapshot.inventoryOwners.has(wallet);
  let concentration: WalletFactorInputs["concentration"];
  if (inventory) {
    concentration = { status: "pool-inventory" };
  } else if (holder) {
    concentration = { status: "known", supplyShareBps: holder.supplyShareBps };
  } else if (!snapshot.holdersKnown) {
    concentration = { status: "unknown" };
  } else {
    concentration = { status: "known", supplyShareBps: 0 };
  }

  const walletTrades = snapshot.trades
    .filter((trade) => trade.wallet === wallet)
    .sort((a, b) => a.timestampUnix - b.timestampUnix);
  const remaining = holder?.amount ?? snapshot.bags.get(wallet)?.amount ?? null;
  const flow =
    snapshot.priceQuote !== null
      ? computeWalletFlow(wallet, walletTrades, remaining, snapshot.priceQuote)
      : null;

  let unrealized: WalletFactorInputs["unrealizedProfitVsLiquidity"];
  if (
    !flow ||
    flow.unrealizedPnlStatus !== "computed" ||
    flow.unrealizedPnlQuote === null ||
    snapshot.quoteReserve === null
  ) {
    unrealized = { status: "unknown" };
  } else {
    unrealized = {
      status: "known",
      paperProfitQuote: asNumber(flow.unrealizedPnlQuote),
      quoteReserve: snapshot.quoteReserve,
    };
  }

  let recent: WalletFactorInputs["recentSelling"];
  if (!snapshot.tapeKnown) {
    recent = { status: "unknown" };
  } else {
    const observed = observedBag(
      remaining === null ? null : asNumber(remaining),
      walletTrades,
      extras.nowUnix ?? Math.floor(Date.now() / 1000),
    );
    recent =
      observed.soldShare === null
        ? { status: "unknown" }
        : { status: "known", soldShareOfBag: observed.soldShare };
  }

  return scoreWallet({
    wallet,
    concentration,
    unrealizedProfitVsLiquidity: unrealized,
    bundleInsiderLinks: bundleState(wallet, snapshot),
    fundingSource: extras.funding,
    recentSelling: recent,
    recyclingProceeds: extras.recycling,
  });
}

async function readBag(
  wallet: string,
  snapshotMint: string,
  decimals: number,
  supplyAtoms: bigint,
): Promise<LiveHolder | null> {
  return readWalletBag(wallet, snapshotMint, decimals, supplyAtoms);
}

export async function loadWalletConfidence(
  req: WalletConfidenceRequest,
): Promise<DrydockResult<WalletConfidenceResponse>> {
  const address = (req.address ?? req.mint ?? "").trim();
  if (!address) {
    return fail("invalid-request", "address is required", "address");
  }
  const wallets = parseWallets(req.wallets);
  if (wallets === null) {
    return fail("invalid-request", "wallets must be Solana addresses", "wallets");
  }
  if (wallets.length > MAX_CONFIDENCE_WALLETS) {
    return fail(
      "invalid-request",
      `wallets max is ${MAX_CONFIDENCE_WALLETS}`,
      "wallets",
    );
  }

  const resolved = await resolveConfidenceMarket(address);
  if (!resolved.ok) {
    if (resolved.error.code === "unknown-address") {
      return {
        ok: false,
        error: { ...resolved.error, code: "unknown-address" },
      };
    }
    return resolved;
  }

  const market = resolved.value;
  const creator = await cheapCreator(market.mint, market.liveMarket.creator);
  const holderMarket = {
    ...market.liveMarket,
    creator,
  };
  const holders = await loadHolders(
    holderMarket,
    market.decimals,
    market.supplyAtoms,
  );
  const holdersKnown = holders.freshness.status !== "unknown";
  const sellableHolders = sellable(holders.holders);

  let selected = wallets;
  if (selected.length === 0) {
    if (!holdersKnown || sellableHolders.length === 0) {
      return fail(
        "holders-unavailable",
        "Wallet confidence needs a holder snapshot when wallets are omitted.",
        "wallets",
      );
    }
    selected = sellableHolders
      .slice(0, DEFAULT_CONFIDENCE_WALLETS)
      .map((row) => row.owner);
  }

  let bundlesKnown = false;
  const bundleMembers = new Set<string>();
  try {
    const bundles = await loadSuspectedBundles(
      holderMarket,
      [],
      holderMarket.creator,
      market.decimals,
    );
    bundlesKnown = true;
    for (const bundle of bundles) {
      if (!bundle.evidence.length) continue;
      for (const row of bundle.wallets) {
        bundleMembers.add(row.owner);
      }
    }
  } catch {
    bundlesKnown = false;
  }
  const tape = await loadMarketTape(holderMarket);
  const tapeKnown = tape.freshness.status !== "unknown";

  const bags = new Map<string, LiveHolder | null>();
  for (const wallet of selected) {
    const known = sellableHolders.find((row) => row.owner === wallet);
    if (known) {
      bags.set(wallet, known);
      continue;
    }
    bags.set(
      wallet,
      await readBag(wallet, market.mint, market.decimals, market.supplyAtoms),
    );
  }

  const snapshot: ConfidenceSnapshot = {
    mint: market.mint,
    inputKind: market.inputKind,
    poolAddress: market.poolAddress,
    supplyAtoms: market.supplyAtoms,
    decimals: market.decimals,
    priceQuote: market.priceQuote,
    quoteReserve: market.quoteReserve,
    holdersKnown,
    holders: sellableHolders,
    inventoryOwners: new Set(holders.inventory.map((row) => row.owner)),
    creator: holderMarket.creator,
    bundlesKnown,
    bundleMembers,
    bundleLinks: new Map(),
    tapeKnown,
    trades: tape.trades,
    bags,
  };

  const topHolders = new Set(
    sellableHolders.slice(0, 10).map((row) => row.owner),
  );
  const mintBuyers = new Set(
    tape.trades.filter((trade) => trade.side === "buy").map((trade) => trade.wallet),
  );

  const fundingByWallet = new Map<string, string>();
  const fundingInputs = new Map<string, WalletFactorInputs["fundingSource"]>();
  for (const wallet of selected) {
    const funding = await classifyFunding({
      wallet,
      creator: holderMarket.creator,
      topHolders,
      mintBuyers,
    });
    fundingInputs.set(wallet, funding);
    if (funding.source) fundingByWallet.set(wallet, funding.source);
  }

  const sourceGroups = new Map<string, string[]>();
  for (const [wallet, source] of fundingByWallet) {
    const list = sourceGroups.get(source) ?? [];
    list.push(wallet);
    sourceGroups.set(source, list);
  }
  for (const members of sourceGroups.values()) {
    const cluster = members.filter((wallet) => bundleMembers.has(wallet));
    if (cluster.length === 0) continue;
    for (const wallet of members) {
      if (!bundleMembers.has(wallet)) {
        snapshot.bundleLinks.set(wallet, cluster[0]!);
      }
    }
  }

  const linkedByWallet = new Map<string, Set<string>>();
  for (const wallet of selected) {
    const linked = new Set<string>();
    const source = fundingByWallet.get(wallet);
    if (source) {
      for (const [other, otherSource] of fundingByWallet) {
        if (other !== wallet && otherSource === source) linked.add(other);
      }
    }
    for (const member of bundleMembers) {
      if (member !== wallet) linked.add(member);
    }
    linkedByWallet.set(wallet, linked);
  }

  const walletsOut: ScoredWallet[] = [];
  for (const wallet of selected) {
    const funding = fundingInputs.get(wallet) ?? { status: "unknown" as const };
    const recycling = await traceRecycling({
      wallet,
      mint: market.mint,
      trades: tape.trades,
      tapeKnown,
      linkedWallets: linkedByWallet.get(wallet) ?? new Set(),
    });
    walletsOut.push(
      scoreFromSnapshot(wallet, snapshot, {
        funding,
        recycling,
      }),
    );
  }

  return ok({
    engine: engineMeta(),
    mint: market.mint,
    inputKind: market.inputKind,
    poolAddress: market.poolAddress,
    weights: WALLET_CONFIDENCE_WEIGHTS,
    wallets: walletsOut,
  });
}
