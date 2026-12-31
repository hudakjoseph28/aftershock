import type {
  DrydockResult,
  LiveTokenSnapshot,
  LiveTokenSubscription,
  LoadLiveTokenRequest,
  PollLiveTokenRequest,
  SubscribeLiveTokenRequest,
} from "./contract";
import { atomsToUi } from "./amounts";
import {
  DEFAULT_CANDLE_INTERVAL_SECONDS,
  DEFAULT_CANDLE_LIMIT,
  DEFAULT_POLL_INTERVAL_MS,
  ENRICHMENT_CACHE_MS,
  MIN_POLL_INTERVAL_MS,
  SAMPLE_CORE_CACHE_MS,
  SAMPLE_LIVE_MINTS,
} from "./constants";
import { LIVE_TOKEN_ENGINE } from "./engine";
import { fail, ok } from "./errors";
import { resolveLiveAddress } from "./resolve";
import { loadPoolState } from "./pool";
import { loadCandles } from "./candles";
import { attachCreatorHolding, loadHolders } from "./holders";
import { loadTokenMetadata } from "./metadata";
import { loadLaunchEvidence, type LaunchEvidence } from "./creator";
import { loadSuspectedBundles } from "./bundles";
import {
  applySellLikelihoodFields,
  buildSellLikelihoodSignals,
  holderInputsFromLive,
  quoteAssetOf,
  UNKNOWN_COST_BASIS,
  UNKNOWN_FUNDING_SOURCE,
  UNKNOWN_SELL_HISTORY,
} from "@/lib/sell-likelihood";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { getDbcClient } from "./clients";
import { loadSolUsd, marketCapUsd, quoteUsdPrice } from "./usd";
import { HOST_LOAD_CACHE_MS } from "@/lib/engine/cache";
import { readCache, readFreshCache, writeCache } from "./cache";
import {
  ROUTE_BUDGET_MS,
  startDeadline,
  withDeadline,
} from "@/lib/engine/deadline";
import { isSampleMint } from "./samples";
import {
  applyEnrichment,
  deferredCreator,
  deferredHoldersFreshness,
  fingerprintOf,
  holderGroupsFromLoad,
  type LiveEnrichment,
  type SnapshotBundle,
} from "./snapshot";
import type {
  LiveTokenLoadValue,
  LiveTokenPollValue,
  HolderLoad,
} from "./types";

const pendingCore = new Map<string, Promise<DrydockResult<SnapshotBundle>>>();
const pendingEnrichment = new Map<string, Promise<DrydockResult<LiveTokenLoadValue>>>();

function coreCacheKey(req: LoadLiveTokenRequest): string {
  const interval = req.candleIntervalSeconds ?? DEFAULT_CANDLE_INTERVAL_SECONDS;
  const limit = req.candleLimit ?? DEFAULT_CANDLE_LIMIT;
  return `core:v1:${req.address.trim()}:${interval}:${limit}`;
}

function enrichmentCacheKey(mint: string): string {
  return `enrich:v2:${mint}`;
}

function coreCacheMs(address: string): number {
  return isSampleMint(address) ? SAMPLE_CORE_CACHE_MS : HOST_LOAD_CACHE_MS;
}

async function buildCoreSnapshot(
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

  const client = market.dbcPoolAddress ? await getDbcClient() : null;
  const interval = req.candleIntervalSeconds ?? DEFAULT_CANDLE_INTERVAL_SECONDS;
  const [candles, metadata, solUsd] = await Promise.all([
    withDeadline(loadCandles(market, interval, req.candleLimit), 2_200, {
      candles: [],
      freshness: {
        status: "unknown",
        fetchedAtUnix: null,
        reason: "Candle lookup ran out of time. Try again in a moment.",
      },
    } as unknown as Awaited<ReturnType<typeof loadCandles>>),
    withDeadline(loadTokenMetadata(client, market.mint, market.dbcPoolAddress), 1_500, {
      metadata: {
        name: market.name ?? market.mint.slice(0, 6),
        symbol: market.symbol ?? market.mint.slice(0, 4),
        imageUrl: null,
      },
      freshness: {
        status: "unknown",
        fetchedAtUnix: null,
        reason: "Metadata lookup ran out of time.",
      },
    } as unknown as Awaited<ReturnType<typeof loadTokenMetadata>>),
    withDeadline(loadSolUsd(), 1_000, undefined),
  ]);

  const supply = atomsToUi(loaded.supplyAtoms, loaded.decimals);
  const quoteUsd = quoteUsdPrice(loaded.pool.quoteMint, solUsd);
  const capQuote = String(Number(loaded.pool.price) * Number(supply));
  const snapshot: LiveTokenSnapshot = {
    address: req.address.trim(),
    inputAddress: req.address.trim(),
    inputKind: market.inputKind,
    mint: market.mint,
    name: metadata.metadata.name,
    symbol: metadata.metadata.symbol,
    decimals: loaded.decimals,
    supply,
    fetchedAtUnix: Math.floor(Date.now() / 1000),
    quoteMethod: market.quoteMethod,
    marketCapQuote: capQuote,
    primaryPool: {
      poolAddress: market.activePoolAddress,
      dex: market.dex,
      quoteMint: loaded.pool.quoteMint,
      quoteSymbol: market.quoteSymbol,
    },
    pool: loaded.pool,
    candles: candles.candles,
    holders: [],
    holderGroups: [],
    creator: deferredCreator(market.creator),
    suspectedBundles: [],
    source: "mainnet",
    quoteKind: "live",
    imageUrl: metadata.metadata.imageUrl,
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
      holders: deferredHoldersFreshness(),
      metadata: metadata.freshness,
    },
    fingerprint: fingerprintOf(snapshot),
  });
}

function mergeCachedEnrichment(bundle: SnapshotBundle): SnapshotBundle {
  const cached = readFreshCache<LiveEnrichment>(
    enrichmentCacheKey(bundle.snapshot.mint),
    ENRICHMENT_CACHE_MS,
  );
  if (!cached) {
    return bundle;
  }
  return applyEnrichment(bundle, cached.value);
}

async function loadCoreBundle(
  req: LoadLiveTokenRequest,
): Promise<DrydockResult<SnapshotBundle>> {
  const key = coreCacheKey(req);
  const fresh = readFreshCache<SnapshotBundle>(key, coreCacheMs(req.address));
  if (fresh) {
    return ok(mergeCachedEnrichment(fresh.value));
  }

  const staleCore = () => {
    const stale = readCache<SnapshotBundle>(key, 24 * 60 * 60_000);
    return stale ? ok(mergeCachedEnrichment(stale.value)) : null;
  };

  const pending = pendingCore.get(key);
  if (pending) {
    const built = await withDeadline(pending, 10_000, null);
    if (built?.ok) return ok(mergeCachedEnrichment(built.value));
    const stale = staleCore();
    if (stale) return stale;
    if (built) return built;
    const late = await pending;
    return late.ok ? ok(mergeCachedEnrichment(late.value)) : late;
  }

  const work = (async () => {
    const started = Date.now();
    const built = await buildCoreSnapshot(req);
    console.info(`[timing] load ${req.address.trim()} ${Date.now() - started}ms ok=${built.ok}`);
    if (built.ok) {
      writeCache(key, built.value, "mainnet-core");
    }
    return built;
  })().finally(() => pendingCore.delete(key));

  pendingCore.set(key, work);
  const built = await withDeadline(work, 10_000, null);
  if (built?.ok) {
    return ok(mergeCachedEnrichment(built.value));
  }
  // Slow or failed refresh: serve the last good snapshot instead of waiting
  // past the route budget or returning an upstream abort as an error.
  const stale = staleCore();
  if (stale) return stale;
  const late = built ?? (await work);
  return late.ok ? ok(mergeCachedEnrichment(late.value)) : late;
}

async function buildEnrichment(
  req: LoadLiveTokenRequest,
): Promise<DrydockResult<LiveTokenLoadValue>> {
  const enrichDeadline = startDeadline(ROUTE_BUDGET_MS);
  // Start the core snapshot and the resolve together, and kick off holder and
  // bundle reads as soon as the market is resolved, in parallel with the core
  // snapshot, so enrichment is not left with only the leftover budget.
  const corePromise = loadCoreBundle(req);
  const resolved = await resolveLiveAddress(req.address);
  const market = resolved.ok ? resolved.value : null;
  const launchEarly = market ? loadLaunchEvidence(market).catch(() => null) : null;
  let core = await withDeadline(
    corePromise,
    Math.max(1_000, enrichDeadline.remainingMs() - 2_000),
    null,
  );
  if (!core) {
    const stale = readCache<SnapshotBundle>(
      coreCacheKey(req),
      24 * 60 * 60_000,
    );
    if (stale) {
      core = ok(mergeCachedEnrichment(stale.value));
    } else {
      core = await corePromise;
    }
  }
  if (!core.ok) {
    return core;
  }
  if (!resolved.ok || !market) {
    return resolved.ok
      ? fail("unknown-mint", "Address could not be resolved.", "address")
      : resolved;
  }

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

  // Holders do not depend on the creator lookup, so start them immediately.
  const holdersEarly = loadHolders(
    { ...market, creator: market.creator },
    loaded.decimals,
    loaded.supplyAtoms,
  ).catch(() => null);

  // Enrichment is lazy but must still answer quickly. Each section gets the
  // remaining route budget; anything unfinished stays unknown and the response
  // is flagged partial. The underlying reads keep going and fill their caches.
  const launch = await withDeadline(
    launchEarly ?? loadLaunchEvidence(market),
    Math.min(6_000, enrichDeadline.remainingMs()),
    null,
  );
  const staleLaunch = launch
    ? null
    : readCache<LaunchEvidence>(`launch:v2:${market.mint}`, 24 * 60 * 60_000);
  const launchEvidence: LaunchEvidence = launch ?? staleLaunch?.value ?? {
    creator: {
      status: "unknown",
      source: "unknown",
      holdingStatus: "unknown",
      evidence: ["Creator lookup ran out of time."],
    },
    sameSlotBuyers: [],
  };
  const holderMarket = {
    ...market,
    creator:
      launchEvidence.creator.status === "known"
        ? launchEvidence.creator.wallet
        : undefined,
  };
  const [holdersResult, bundlesResult, tapeResult] = await Promise.all([
    withDeadline(
      holdersEarly ?? loadHolders(holderMarket, loaded.decimals, loaded.supplyAtoms),
      enrichDeadline.remainingMs(),
      null,
    ),
    withDeadline(
      loadSuspectedBundles(
        market,
        launchEvidence.sameSlotBuyers,
        launchEvidence.creator.wallet,
        loaded.decimals,
      ),
      enrichDeadline.remainingMs(),
      null,
    ),
    withDeadline(loadMarketTape(holderMarket), enrichDeadline.remainingMs(), null),
  ]);
  // Holders start before the Bags creator is known, so restamp the creator bag
  // once launch evidence names the wallet whose holding status the snapshot uses.
  const stampedHolders = holdersResult;
  const enrichPartial = !launch || !stampedHolders || !bundlesResult || !tapeResult;
  const holders: HolderLoad = stampedHolders ?? {
    holders: [],
    inventory: [],
    excluded: [],
    freshness: {
      status: "unknown",
      fetchedAtUnix: null,
      reason: "Holder lookup ran out of time. Try again in a moment.",
    },
  };
  if (holderMarket.creator && holders.freshness.status !== "unknown") {
    await withDeadline(
      attachCreatorHolding(
        holders.holders,
        holderMarket,
        loaded.decimals,
        loaded.supplyAtoms,
      ),
      Math.min(2_000, enrichDeadline.remainingMs()),
      undefined,
    );
  }
  const suspectedBundles = bundlesResult ?? [];

  const quoteAsset = quoteAssetOf(holderMarket);
  let signals: Awaited<ReturnType<typeof buildSellLikelihoodSignals>> | null =
    null;
  if (tapeResult) {
    try {
      signals = await withDeadline(
        buildSellLikelihoodSignals({
          mint: market.mint,
          symbol: market.symbol ?? core.value.snapshot.symbol,
          priceQuote: loaded.pool.price || core.value.snapshot.pool.price || null,
          quoteAsset,
          creator: holderMarket.creator,
          holders: holderInputsFromLive(holders.holders),
          tape: tapeResult,
          bundles: suspectedBundles,
          bundlesKnown: Boolean(bundlesResult),
          skipFunding: enrichDeadline.remainingMs() < 4_000,
        }),
        enrichDeadline.remainingMs(),
        null,
      );
    } catch {
      signals = null;
    }
  }
  // Keep the v7 holder fields even when the tape or scoring pass misses the
  // route budget. Unknown is the contract value when evidence is missing.
  const enrichedHolders = holders.holders.map((row) => {
    const fields = signals?.get(row.owner) ?? {
      costBasis: UNKNOWN_COST_BASIS(quoteAsset),
      unrealizedPnlMultiple: null,
      sellHistory: UNKNOWN_SELL_HISTORY,
      fundingSource: UNKNOWN_FUNDING_SOURCE,
      linkedClusters: [],
      sellLikelihood: null,
      sellLikelihoodReasons: [],
    };
    return applySellLikelihoodFields(
      row,
      row.excludedFromSellImpact ? { ...fields, sellLikelihood: null } : fields,
    );
  });

  const enrichment: LiveEnrichment = {
    mint: market.mint,
    decimals: loaded.decimals,
    supplyAtoms: loaded.supplyAtoms.toString(),
    holders: enrichedHolders,
    inventory: holders.inventory,
    excluded: holders.excluded,
    holderGroups: holderGroupsFromLoad(
      holders.holders,
      holders.inventory,
      core.value.snapshot.supply,
    ),
    creator: launchEvidence.creator,
    suspectedBundles,
    imageUrl: holders.imageUrl,
    totalHolders: holders.totalHolders,
    holdersFreshness: holders.freshness,
  };
  if (!enrichPartial) {
    writeCache(enrichmentCacheKey(market.mint), enrichment, "mainnet-enrichment");
  }

  const merged = applyEnrichment(core.value, enrichment);
  if (!enrichPartial) {
    writeCache(coreCacheKey(req), merged, "mainnet-enriched");
  }
  console.info(
    `[timing] enrich ${req.address.trim()} ${Date.now() - enrichDeadline.startedAt}ms partial=${enrichPartial}`,
  );

  return ok({
    engine: LIVE_TOKEN_ENGINE,
    snapshot: merged.snapshot,
    freshness: merged.freshness,
    partial: enrichPartial,
  });
}

export async function loadLiveToken(
  req: LoadLiveTokenRequest,
): Promise<DrydockResult<LiveTokenLoadValue>> {
  if (!req || typeof req.address !== "string") {
    return fail("invalid-request", "address is required", "address");
  }
  const built = await loadCoreBundle(req);
  if (!built.ok) {
    return built;
  }
  return ok({
    engine: LIVE_TOKEN_ENGINE,
    snapshot: built.value.snapshot,
    freshness: built.value.freshness,
  });
}

export async function enrichLiveToken(
  req: LoadLiveTokenRequest,
): Promise<DrydockResult<LiveTokenLoadValue>> {
  if (!req || typeof req.address !== "string") {
    return fail("invalid-request", "address is required", "address");
  }
  const key = req.address.trim();
  const pending = pendingEnrichment.get(key);
  if (pending) {
    return pending;
  }
  const work = buildEnrichment(req).finally(() => pendingEnrichment.delete(key));
  pendingEnrichment.set(key, work);
  return work;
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
  const built = await loadCoreBundle({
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

let sampleWarmupStarted = false;

export function startSampleWarmup(): void {
  if (sampleWarmupStarted || process.env.LIVE_TOKEN_SKIP_WARMUP === "1") {
    return;
  }
  sampleWarmupStarted = true;
  void warmSampleLiveTokens();
}

export async function warmSampleLiveTokens(): Promise<void> {
  for (const mint of SAMPLE_LIVE_MINTS) {
    try {
      await loadLiveToken({
        address: mint,
        candleIntervalSeconds: DEFAULT_CANDLE_INTERVAL_SECONDS,
        candleLimit: DEFAULT_CANDLE_LIMIT,
      });
    } catch {
      // Sample warmup is best-effort and must not invent fallback data.
    }
  }
}

export const liveTokenApi = {
  loadLiveToken,
  enrichLiveToken,
  pollLiveToken,
  subscribeLiveToken,
};
