import { isContractAddress } from "@/lib/live-token/address";
import { loadSuspectedBundles } from "@/lib/live-token/bundles";
import type { DrydockResult, EngineMeta, LiveHolder } from "@/lib/live-token/contract";
import { fail, ok } from "@/lib/live-token/errors";
import { loadHolders } from "@/lib/live-token/holders";
import type { HolderLoad } from "@/lib/live-token/types";
import { LIVE_TOKEN_ENGINE } from "@/lib/live-token/engine";
import { RUGCHECK_REPORT_BASE } from "@/lib/live-token/constants";
import { fetchJson } from "@/lib/live-token/rpc";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { readWalletBag } from "@/lib/market-tape/market";
import { asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { computeWalletFlow } from "@/lib/token-analytics/pnl";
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
  const holderResults = await Promise.all([
    withDeadline(holdersPromise, deadline.remainingMs(), null),
    withDeadline(bundlesPromise, deadline.remainingMs(), null),
    withDeadline(tapePromise, deadline.remainingMs(), null),
  ]);
  let holders = holderResults[0];
  const bundles = holderResults[1];
  const tape = holderResults[2];
  const creator = await creatorPromise;
  if (!holderMarket.creator && creator) holderMarket.creator = creator;
  if (!holders) {
    // Holder read ran out of time: use the last cached holder snapshot if any.
    const cachedHolders = readCache<{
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
  if (!bundles) partial = true;
  if (!tape) partial = true;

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

  const bundleMembers = new Set<string>();
  const bundlesKnown = Boolean(bundles);
  for (const bundle of bundles ?? []) {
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
  };

  const topHolders = new Set(
    sellableHolders.slice(0, 10).map((row) => row.owner),
  );
  const mintBuyers = new Set(
    (tape?.trades ?? [])
      .filter((trade) => trade.side === "buy")
      .map((trade) => trade.wallet),
  );

  // Per-wallet evidence in parallel (4 at a time), 4s per wallet, cached 5 min.
  const fundingInputs = new Map<string, WalletFactorInputs["fundingSource"]>();
  const fundingByWallet = new Map<string, string>();
  const uncachedFunding = selected.filter((wallet) => {
    const hit = readWalletCache<WalletFactorInputs["fundingSource"]>(
      `conf-funding:${market.mint}:${wallet}`,
    );
    if (!hit) return true;
    fundingInputs.set(wallet, hit);
    return false;
  });
  await mapWithConcurrency(
    uncachedFunding.map((wallet) => async () => {
      const funding = await withDeadline(
        classifyFunding({
          wallet,
          creator: holderMarket.creator,
          topHolders,
          mintBuyers,
        }),
        Math.min(4_000, deadline.remainingMs()),
        null,
      );
      if (funding) {
        fundingInputs.set(wallet, funding);
        if (funding.status !== "unknown") {
          writeWalletCache(`conf-funding:${market.mint}:${wallet}`, funding);
        }
      }
    }),
    4,
    deadline,
  );
  for (const [wallet, funding] of fundingInputs) {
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

  const recyclingByWallet = new Map<string, WalletFactorInputs["recyclingProceeds"]>();
  const uncachedRecycling = selected.filter((wallet) => {
    const hit = readWalletCache<WalletFactorInputs["recyclingProceeds"]>(
      `conf-recycle:${market.mint}:${wallet}`,
    );
    if (!hit) return true;
    recyclingByWallet.set(wallet, hit);
    return false;
  });
  await mapWithConcurrency(
    uncachedRecycling.map((wallet) => async () => {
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

  const walletsOut: ScoredWallet[] = selected.map((wallet) => {
    const funding = fundingInputs.get(wallet) ?? { status: "unknown" as const };
    const recycling = recyclingByWallet.get(wallet) ?? { status: "unknown" as const };
    if (!fundingInputs.has(wallet) || !recyclingByWallet.has(wallet)) partial = true;
    return scoreFromSnapshot(wallet, snapshot, { funding, recycling });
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
    partial,
  });
}
