import { isContractAddress } from "@/lib/live-token/address";
import { loadSuspectedBundles } from "@/lib/live-token/bundles";
import type {
  DrydockResult,
  EngineMeta,
  LiveHolder,
} from "@/lib/live-token/contract";
import { fail, ok } from "@/lib/live-token/errors";
import { loadHolders } from "@/lib/live-token/holders";
import {
  classifyKnownAddress,
  excludedRowsFromInventory,
  sellableHolders as filterSellableHolders,
} from "@/lib/live-token/exclusions";
import type { HolderLoad } from "@/lib/live-token/types";
import { LIVE_TOKEN_ENGINE } from "@/lib/live-token/engine";
import { RUGCHECK_REPORT_BASE } from "@/lib/live-token/constants";
import { fetchJson } from "@/lib/live-token/rpc";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { readWalletBag } from "@/lib/market-tape/market";
import { asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { computeWalletFlow } from "@/lib/token-analytics/pnl";
import {
  buildSellLikelihoodSignals,
  fundingInputFromSource,
  quoteAssetOf,
  type SellLikelihoodFields,
} from "@/lib/sell-likelihood";
import { classifyFunding } from "./funding";
import {
  mapWithConcurrency,
  ROUTE_BUDGET_MS,
  startDeadline,
  withDeadline,
} from "@/lib/engine/deadline";
import { readCache, readFreshCache, writeCache } from "@/lib/live-token/cache";
import { resolveConfidenceMarket, type ConfidenceInputKind } from "./identity";
import { traceRecycling } from "./recycle";
import { scoreWallet, type ScoredWallet, type WalletFactorInputs } from "./score";
import {
  DEFAULT_CONFIDENCE_WALLETS,
  LARGE_SELL_SOL,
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

const WALLET_EVIDENCE_CACHE_MS = 5 * 60 * 1000;

function readWalletCache<T>(key: string): T | null {
  return readFreshCache<T>(key, WALLET_EVIDENCE_CACHE_MS)?.value ?? null;
}

function writeWalletCache<T>(key: string, value: T): void {
  writeCache(key, value, "wallet-confidence");
}

export interface WalletConfidenceResponse {
  partial?: boolean;
  engine: EngineMeta;
  mint: string;
  inputKind: ConfidenceInputKind;
  poolAddress: string;
  weights: typeof WALLET_CONFIDENCE_WEIGHTS;
  wallets: ScoredWallet[];
  excluded?: ReturnType<typeof excludedRowsFromInventory>;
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
  signals?: Map<string, SellLikelihoodFields>;
  quoteAsset?: string;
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
  return filterSellableHolders(holders);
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
    signals?: SellLikelihoodFields;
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
  if (
    unrealized.status === "unknown" &&
    extras.signals?.costBasis.status === "estimated" &&
    extras.signals.unrealizedPnlMultiple !== null &&
    snapshot.quoteReserve !== null &&
    remaining !== null &&
    snapshot.priceQuote !== null
  ) {
    const mark = asNumber(remaining) * asNumber(snapshot.priceQuote);
    const cost =
      extras.signals.costBasis.quotePerToken === null
        ? null
        : asNumber(extras.signals.costBasis.quotePerToken) * asNumber(remaining);
    if (cost !== null) {
      unrealized = {
        status: "known",
        paperProfitQuote: Math.max(0, mark - cost),
        quoteReserve: snapshot.quoteReserve,
      };
    }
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

  let funding = extras.funding;
  if (funding.status === "unknown" && extras.signals?.fundingSource.status === "known") {
    funding = fundingInputFromSource(extras.signals.fundingSource);
  }

  let bundles = bundleState(wallet, snapshot);
  if (
    bundles.status === "unknown" &&
    extras.signals &&
    extras.signals.linkedClusters.length > 0
  ) {
    const coordinated = extras.signals.linkedClusters.some(
      (cluster) =>
        cluster.kind === "bundle" || cluster.kind === "same-block-buys",
    );
    bundles = {
      status: "known",
      inCluster: coordinated,
      linkedToClusterWallet: !coordinated,
      evidence: extras.signals.linkedClusters[0]?.evidence[0],
    };
  }

  const scored = scoreWallet({
    wallet,
    concentration,
    unrealizedProfitVsLiquidity: unrealized,
    bundleInsiderLinks: bundles,
    fundingSource: funding,
    recentSelling: recent,
    recyclingProceeds: extras.recycling,
    costBasis: extras.signals
      ? {
          costBasis: extras.signals.costBasis,
          unrealizedPnlMultiple: extras.signals.unrealizedPnlMultiple,
        }
      : undefined,
    sellHistory: extras.signals?.sellHistory,
    linkedClusters: extras.signals ? extras.signals.linkedClusters : undefined,
    sellLikelihood: extras.signals?.sellLikelihood,
  });
  if (!extras.signals) {
    return scored;
  }
  return {
    ...scored,
    costBasis: extras.signals.costBasis,
    unrealizedPnlMultiple: extras.signals.unrealizedPnlMultiple,
    sellHistory: extras.signals.sellHistory,
    fundingSource: extras.signals.fundingSource,
    linkedClusters: extras.signals.linkedClusters,
    sellLikelihood: extras.signals.sellLikelihood,
    sellLikelihoodReasons: extras.signals.sellLikelihoodReasons,
  };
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

  const deadline = startDeadline(ROUTE_BUDGET_MS);
  let partial = false;

  const resolved = await withDeadline(
    resolveConfidenceMarket(address),
    deadline.remainingMs(),
    null,
  );
  if (!resolved) {
    return fail(
      "invalid-request",
      "Token lookup ran out of time. Try again in a moment.",
      "address",
    );
  }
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
  // Creator lookup runs alongside the holder read instead of before it.
  const creatorPromise = withDeadline(
    cheapCreator(market.mint, market.liveMarket.creator),
    Math.min(4_000, deadline.remainingMs()),
    undefined,
  );
  const holderMarket = {
    ...market.liveMarket,
    creator: market.liveMarket.creator,
  };

  // Bags for explicitly requested wallets do not depend on the holder
  // snapshot. Read them in parallel so concentration is known even when the
  // holder list runs out of time.
  const directBags = new Map<string, Promise<LiveHolder | null>>();
  for (const wallet of wallets.slice(0, 10)) {
    directBags.set(
      wallet,
      withDeadline(
        readBag(wallet, market.mint, market.decimals, market.supplyAtoms),
        Math.min(6_000, deadline.remainingMs()),
        null,
      ).catch(() => null),
    );
  }

  // Shared evidence in parallel, each bounded by the route deadline.
  const holdersPromise = loadHolders(
    holderMarket,
    market.decimals,
    market.supplyAtoms,
  );
  const bundlesPromise = loadSuspectedBundles(
    holderMarket,
    [],
    holderMarket.creator,
    market.decimals,
  );
  const tapePromise = loadMarketTape(holderMarket);
  let holders = await withDeadline(
    holdersPromise,
    deadline.remainingMs(),
    null,
  );
  const creator = await creatorPromise;
  if (!holderMarket.creator && creator) holderMarket.creator = creator;
  if (!holders) {
    // Holder read ran out of time: use the last cached holder snapshot if any.
    const cachedHolders =
      readCache<{
        holders: LiveHolder[];
        inventory: LiveHolder[];
      }>(`holders:v3:${market.mint}`, 24 * 60 * 60_000) ??
      readCache<{
        holders: LiveHolder[];
        inventory: LiveHolder[];
      }>(`holders:v2:${market.mint}`, 24 * 60 * 60_000);
    if (cachedHolders) {
      holders = {
        holders: cachedHolders.value.holders,
        inventory: cachedHolders.value.inventory,
        freshness: {
          status: "ok",
          fetchedAtUnix: cachedHolders.fetchedAtUnix,
          source: cachedHolders.source,
        },
      } as HolderLoad;
    }
  }
  if (!holders) partial = true;

  const holdersKnown = holders ? holders.freshness.status !== "unknown" : false;
  const sellableHolders = holders ? sellable(holders.holders) : [];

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

  const topHolders = new Set(
    sellableHolders.slice(0, 10).map((row) => row.owner),
  );
  const fundingInputs = new Map<string, WalletFactorInputs["fundingSource"]>();
  const uncachedFunding = selected.filter((wallet) => {
    const hit = readWalletCache<WalletFactorInputs["fundingSource"]>(
      `conf-funding:${market.mint}:${wallet}`,
    );
    if (!hit) return true;
    fundingInputs.set(wallet, hit);
    return false;
  });
  // Signature history is slow on keyless RPC. Start it as soon as the holder
  // set is known so it overlaps the tape and bundle reads.
  const fundingWork = mapWithConcurrency(
    uncachedFunding.map((wallet) => async () => {
      const funding = await withDeadline(
        classifyFunding({
          wallet,
          creator: holderMarket.creator,
          topHolders,
          mintBuyers: new Set(),
          skipHop: true,
        }),
        Math.min(8_000, deadline.remainingMs()),
        null,
      );
      if (funding) {
        fundingInputs.set(wallet, funding);
        if (funding.status !== "unknown") {
          writeWalletCache(`conf-funding:${market.mint}:${wallet}`, funding);
        }
      }
    }),
    1,
    deadline,
  );

  const [bundles, tape] = await Promise.all([
    withDeadline(bundlesPromise, deadline.remainingMs(), null),
    withDeadline(tapePromise, deadline.remainingMs(), null),
  ]);
  if (!bundles) partial = true;
  if (!tape) partial = true;

  const bundleMembers = new Set<string>();
  const bundlesKnown = Boolean(bundles);
  const suspectedBundles = bundles ?? [];
  for (const bundle of suspectedBundles) {
    if (!bundle.evidence.length) continue;
    for (const row of bundle.wallets) {
      bundleMembers.add(row.owner);
    }
  }
  const tapeKnown = tape ? tape.freshness.status !== "unknown" : false;

  const bags = new Map<string, LiveHolder | null>();
  const missingBags: string[] = [];
  for (const wallet of selected) {
    const known = sellableHolders.find((row) => row.owner === wallet);
    if (known) bags.set(wallet, known);
    else missingBags.push(wallet);
  }
  if (missingBags.length > 0) {
    const bagResults = await mapWithConcurrency(
      missingBags.map((wallet) => () =>
        withDeadline(
          readBag(wallet, market.mint, market.decimals, market.supplyAtoms),
          Math.min(4_000, deadline.remainingMs()),
          null,
        ),
      ),
      4,
      deadline,
    );
    missingBags.forEach((wallet, index) => {
      bags.set(wallet, bagResults[index] ?? null);
    });
  }
  for (const [wallet, pending] of directBags) {
    if (bags.get(wallet)) continue;
    const bag = await pending;
    if (bag) bags.set(wallet, bag);
  }

  let signals = new Map<string, SellLikelihoodFields>();
  if (tape) {
    const signalContext = {
      mint: market.mint,
      symbol: market.liveMarket.symbol,
      priceQuote: market.priceQuote,
      quoteAsset: quoteAssetOf(market.liveMarket),
      creator: holderMarket.creator,
      holders: selected.map((wallet) => {
        const holder =
          sellableHolders.find((row) => row.owner === wallet) ??
          bags.get(wallet) ??
          null;
        return {
          wallet,
          amount: holder?.amount ?? null,
          supplyShareBps: holder?.supplyShareBps ?? null,
        };
      }),
      tape,
      bundles: suspectedBundles,
      bundlesKnown,
    };
    try {
      // Tape, cost basis, and sell history do not need funding RPCs. Keep those
      // fields even when the later funding pass misses the route budget.
      signals = await buildSellLikelihoodSignals({
        ...signalContext,
        skipFunding: true,
      });
    } catch {
      signals = new Map();
      partial = true;
    }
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
    inventoryOwners: new Set((holders?.inventory ?? []).map((row) => row.owner)),
    creator: holderMarket.creator,
    bundlesKnown,
    bundleMembers,
    bundleLinks: new Map(),
    tapeKnown,
    trades: tape?.trades ?? [],
    bags,
    signals,
    quoteAsset: quoteAssetOf(market.liveMarket),
  };

  const fundingByWallet = new Map<string, string>();

  const recyclingByWallet = new Map<string, WalletFactorInputs["recyclingProceeds"]>();
  const recycleNeedsTrace: string[] = [];
  for (const wallet of selected) {
    const hit = readWalletCache<WalletFactorInputs["recyclingProceeds"]>(
      `conf-recycle:${market.mint}:${wallet}`,
    );
    if (hit) {
      recyclingByWallet.set(wallet, hit);
      continue;
    }
    if (!tapeKnown) continue;
    const walletTrades = (tape?.trades ?? []).filter((trade) => trade.wallet === wallet);
    const largeSell = walletTrades.some(
      (trade) =>
        trade.side === "sell" && asNumber(trade.quoteAmount) >= LARGE_SELL_SOL,
    );
    if (!largeSell) {
      const known = {
        status: "known" as const,
        linkedWalletBoughtBack: false,
        recipientBoughtBack: false,
      };
      recyclingByWallet.set(wallet, known);
      writeWalletCache(`conf-recycle:${market.mint}:${wallet}`, known);
      continue;
    }
    recycleNeedsTrace.push(wallet);
  }

  await fundingWork;

  for (const [wallet, funding] of fundingInputs) {
    if (funding.source) fundingByWallet.set(wallet, funding.source);
    const current = signals.get(wallet);
    if (current && funding.status === "known") {
      signals.set(wallet, {
        ...current,
        fundingSource: {
          status: "known",
          address: funding.source ?? null,
          kind: funding.kind ?? "other",
          label: funding.source ? `Funded by ${funding.source}` : "Funded by another wallet",
        },
      });
    }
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

  await mapWithConcurrency(
    recycleNeedsTrace.map((wallet) => async () => {
      const recycling = await withDeadline(
        traceRecycling({
          wallet,
          mint: market.mint,
          trades: tape?.trades ?? [],
          tapeKnown,
          linkedWallets: linkedByWallet.get(wallet) ?? new Set(),
        }),
        Math.min(4_000, deadline.remainingMs()),
        null,
      );
      if (recycling) {
        recyclingByWallet.set(wallet, recycling);
        if (recycling.status !== "unknown") {
          writeWalletCache(`conf-recycle:${market.mint}:${wallet}`, recycling);
        }
      }
    }),
    4,
    deadline,
  );

  const excluded = excludedRowsFromInventory(holders?.inventory ?? []);
  const excludedOwners = new Set(excluded.map((row) => row.owner));
  const walletsOut: ScoredWallet[] = selected.map((wallet) => {
    const inventoryRow = (holders?.inventory ?? []).find((row) => row.owner === wallet);
    const knownExclusion = classifyKnownAddress(wallet);
    if (excludedOwners.has(wallet) || inventoryRow || knownExclusion) {
      return {
        wallet,
        score: null,
        scoreStatus: "excluded" as const,
        label: inventoryRow?.label ?? knownExclusion?.label ?? null,
        exclusionKind:
          inventoryRow?.exclusionKind ?? knownExclusion?.exclusionKind ?? null,
        excludedFromSellImpact: true,
        factors: [],
        sellLikelihood: null,
        sellLikelihoodReasons: [],
      };
    }
    const funding = fundingInputs.get(wallet) ?? { status: "unknown" as const };
    const recycling = recyclingByWallet.get(wallet) ?? { status: "unknown" as const };
    if (!fundingInputs.has(wallet) || !recyclingByWallet.has(wallet)) partial = true;
    return scoreFromSnapshot(wallet, snapshot, {
      funding,
      recycling,
      signals: signals.get(wallet),
    });
  });
  if (deadline.expired()) partial = true;

  console.info(
    `[timing] wallet-confidence ${address} ${Date.now() - deadline.startedAt}ms partial=${partial}`,
  );
  return ok({
    engine: engineMeta(),
    mint: market.mint,
    inputKind: market.inputKind,
    poolAddress: market.poolAddress,
    weights: WALLET_CONFIDENCE_WEIGHTS,
    wallets: walletsOut,
    excluded,
    partial,
  });
}
