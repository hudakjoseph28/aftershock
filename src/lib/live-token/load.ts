import type {
  DrydockResult,
  LiveTokenSnapshot,
  LiveTokenSubscription,
  LoadLiveTokenRequest,
  PollLiveTokenRequest,
  SubscribeLiveTokenRequest,
} from "./contract";
import { atomsToUi, supplyShareBps } from "./amounts";
import {
  DEFAULT_POLL_INTERVAL_MS,
  MIN_POLL_INTERVAL_MS,
} from "./constants";
import { LIVE_TOKEN_ENGINE } from "./engine";
import { fail, ok } from "./errors";
import { resolveLiveAddress } from "./resolve";
import { loadPoolState } from "./pool";
import { loadCandles } from "./candles";
import { loadHolders } from "./holders";
import { loadTokenMetadata } from "./metadata";
import { buildHolderGroups } from "./groups";
import { loadLaunchEvidence } from "./creator";
import { loadSuspectedBundles } from "./bundles";
import { getDbcClient } from "./clients";
import { loadSolUsd, marketCapUsd, quoteUsdPrice } from "./usd";
import type {
  LiveTokenFreshness,
  LiveTokenLoadValue,
  LiveTokenPollValue,
} from "./types";

interface SnapshotBundle {
  snapshot: LiveTokenSnapshot;
  freshness: LiveTokenFreshness;
  fingerprint: string;
}

function withCreatorHolding(
  creator: NonNullable<LiveTokenSnapshot["creator"]>,
  holders: LiveTokenSnapshot["holders"],
  holderStatus: string,
): NonNullable<LiveTokenSnapshot["creator"]> {
  if (creator.status !== "known" || !creator.wallet) {
    return { ...creator, holdingStatus: "unknown" };
  }
  if (holderStatus === "unknown") {
    return { ...creator, holdingStatus: "unknown" };
  }
  const row = holders.find((holder) => holder.owner === creator.wallet);
  if (!row) {
    return { ...creator, holdingStatus: "unknown" };
  }
  return {
    ...creator,
    holdingAmount: row.amount,
    holdingStatus: Number(row.amount) > 0 ? "held" : "zero",
  };
}

function fingerprintOf(snapshot: LiveTokenSnapshot): string {
  return [
    snapshot.pool.poolAddress,
    snapshot.pool.sqrtPrice,
    snapshot.pool.quoteReserve,
    snapshot.pool.baseReserve,
    snapshot.pool.migrated ? "1" : "0",
    snapshot.candles.at(-1)?.t ?? "",
    snapshot.candles.at(-1)?.close ?? "",
    snapshot.holders.map((row) => `${row.owner}:${row.amount}`).join(","),
  ].join("|");
}

async function buildSnapshot(
  req: LoadLiveTokenRequest,
): Promise<DrydockResult<SnapshotBundle>> {
  const resolved = await resolveLiveAddress(req.address);
  if (!resolved.ok) {
    return resolved;
  }
  const market = resolved.value;

  let loaded;
  try {
    loaded = await loadPoolState(market);
  } catch (error) {
    return fail(
      "unknown-mint",
      error instanceof Error ? error.message : "Pool state could not be read.",
      "address",
    );
  }

  const client = await getDbcClient();
  const interval = req.candleIntervalSeconds ?? 300;
  const launch = await loadLaunchEvidence(market);
  const holderMarket = {
    ...market,
    creator: launch.creator.status === "known" ? launch.creator.wallet : undefined,
  };
  const [candles, holders, metadata, solUsd, suspectedBundles] = await Promise.all([
    loadCandles(market, interval, req.candleLimit),
    loadHolders(holderMarket, loaded.decimals, loaded.supplyAtoms),
    loadTokenMetadata(client, market.mint, market.dbcPoolAddress),
    loadSolUsd(),
    loadSuspectedBundles(
      market,
      launch.sameSlotBuyers,
      launch.creator.wallet,
      loaded.decimals,
    ),
  ]);

  const supply = atomsToUi(loaded.supplyAtoms, loaded.decimals);
  const quoteUsd = quoteUsdPrice(loaded.pool.quoteMint, solUsd);
  const capQuote = String(Number(loaded.pool.price) * Number(supply));
  const holderGroups = buildHolderGroups(
    holders.holders,
    holders.inventory,
    supply,
  );
  const primaryBundle = suspectedBundles[0];
  if (primaryBundle) {
    holderGroups.push({
      id: "suspected-bundle",
      kind: "bundle",
      label: "Suspected bundle",
      tokenAmount: primaryBundle.wallets
        .reduce((sum, wallet) => sum + Number(wallet.amount), 0)
        .toString(),
      supplyShareBps: supplyShareBps(
        primaryBundle.wallets.reduce((sum, wallet) => {
          const [whole, frac = ""] = wallet.amount.split(".");
          return (
            sum +
            BigInt(whole || "0") * BigInt(10) ** BigInt(loaded.decimals) +
            BigInt((frac + "0".repeat(loaded.decimals)).slice(0, loaded.decimals) || "0")
          );
        }, BigInt(0)),
        loaded.supplyAtoms,
      ),
      walletCount: primaryBundle.walletCount,
      wallets: primaryBundle.wallets,
      isPoolInventory: false,
    });
  }
  const snapshot: LiveTokenSnapshot = {
    address: req.address.trim(),
    mint: market.mint,
    name: metadata.metadata.name,
    symbol: metadata.metadata.symbol,
    decimals: loaded.decimals,
    supply,
    fetchedAtUnix: Math.floor(Date.now() / 1000),
    pool: loaded.pool,
    candles: candles.candles,
    holders: holders.holders,
    holderGroups,
    creator: withCreatorHolding(
      launch.creator,
      holders.holders,
      holders.freshness.status,
    ),
    suspectedBundles,
    source: "mainnet",
    quoteKind: "dbc",
    imageUrl: holders.imageUrl ?? metadata.metadata.imageUrl,
    totalHolders: holders.totalHolders,
    candleIntervalSeconds: interval,
    solUsd,
    quoteUsd,
    marketCapUsd: marketCapUsd(capQuote, quoteUsd),
  };

  return ok({
    snapshot,
    freshness: {
      pool: loaded.freshness,
      candles: candles.freshness,
      holders: holders.freshness,
      metadata: metadata.freshness,
    },
    fingerprint: fingerprintOf(snapshot),
  });
}

export async function loadLiveToken(
  req: LoadLiveTokenRequest,
): Promise<DrydockResult<LiveTokenLoadValue>> {
  if (!req || typeof req.address !== "string") {
    return fail("invalid-request", "address is required", "address");
  }
  const built = await buildSnapshot(req);
  if (!built.ok) {
    return built;
  }
  return ok({
    engine: LIVE_TOKEN_ENGINE,
    snapshot: built.value.snapshot,
    freshness: built.value.freshness,
  });
}

function encodeCursor(fingerprint: string, fetchedAtUnix: number): string {
  return Buffer.from(
    JSON.stringify({ fingerprint, fetchedAtUnix }),
    "utf8",
  ).toString("base64url");
}

function decodeCursor(
  cursor?: string,
): { fingerprint: string; fetchedAtUnix: number } | null {
  if (!cursor) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { fingerprint?: string; fetchedAtUnix?: number };
    if (!parsed.fingerprint || typeof parsed.fetchedAtUnix !== "number") {
      return null;
    }
    return {
      fingerprint: parsed.fingerprint,
      fetchedAtUnix: parsed.fetchedAtUnix,
    };
  } catch {
    return null;
  }
}

export async function pollLiveToken(
  req: PollLiveTokenRequest,
): Promise<DrydockResult<LiveTokenPollValue>> {
  if (!req || typeof req.address !== "string") {
    return fail("invalid-request", "address is required", "address");
  }
  const built = await buildSnapshot({
    address: req.address,
    candleIntervalSeconds: req.candleIntervalSeconds,
    candleLimit: req.candleLimit,
  });
  if (!built.ok) {
    return built;
  }
  const previous = decodeCursor(req.cursor);
  const cursor = encodeCursor(
    built.value.fingerprint,
    built.value.snapshot.fetchedAtUnix,
  );
  return ok({
    engine: LIVE_TOKEN_ENGINE,
    snapshot: built.value.snapshot,
    cursor,
    changed: !previous || previous.fingerprint !== built.value.fingerprint,
    freshness: built.value.freshness,
  });
}

export async function subscribeLiveToken(
  req: SubscribeLiveTokenRequest,
  onSnapshot: (snapshot: LiveTokenSnapshot) => void,
): Promise<DrydockResult<LiveTokenSubscription>> {
  if (!req || typeof req.address !== "string") {
    return fail("invalid-request", "address is required", "address");
  }
  const intervalMs = Math.max(
    MIN_POLL_INTERVAL_MS,
    req.intervalMs ?? DEFAULT_POLL_INTERVAL_MS,
  );

  const first = await loadLiveToken({ address: req.address });
  if (!first.ok) {
    return first;
  }
  onSnapshot(first.value.snapshot);

  const timer = setInterval(() => {
    void loadLiveToken({ address: req.address }).then((next) => {
      if (next.ok) {
        onSnapshot(next.value.snapshot);
      }
    });
  }, intervalMs);

  return ok({
    unsubscribe: () => {
      clearInterval(timer);
    },
  });
}

export const liveTokenApi = {
  loadLiveToken,
  pollLiveToken,
  subscribeLiveToken,
};
