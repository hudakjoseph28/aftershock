import { withDeadline } from "@/lib/engine/deadline";
import { BN } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import type { LiveTokenSnapshot } from "./contract";
import {
  liveDbcPool,
  poolConfigFromLive,
  type DbcQuoteConfig,
  type DbcVirtualPool,
} from "./dbc";
import { cloneDammPool } from "./damm";
import type { SimSession } from "./session";
import {
  loadLiveToken as loadLiveSnapshot,
  pollLiveToken as pollLiveSnapshot,
  subscribeLiveToken as subscribeLiveSnapshot,
} from "@/lib/live-token/load";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { getDammClient, getDbcClient } from "@/lib/live-token/clients";
import { ensureMainnet } from "@/lib/live-token/rpc";
import type {
  LoadLiveTokenRequest,
  PollLiveTokenRequest,
  SubscribeLiveTokenRequest,
  LiveTokenSubscription,
  DrydockResult,
} from "./contract";

export interface LiveCacheEntry {
  snapshot: LiveTokenSnapshot;
  session: SimSession;
  slot: number;
}

const pinned = new Map<string, LiveCacheEntry>();

function cacheKeys(address: string, snapshot: LiveTokenSnapshot): string[] {
  return [
    address,
    snapshot.address,
    snapshot.mint,
    snapshot.pool.poolAddress,
    snapshot.pool.dammV2PoolAddress,
  ].filter((value): value is string => Boolean(value));
}

function remember(entry: LiveCacheEntry): void {
  for (const key of cacheKeys(entry.snapshot.address, entry.snapshot)) {
    pinned.set(key, entry);
  }
}

async function buildSession(
  snapshot: LiveTokenSnapshot,
): Promise<{ session: SimSession; slot: number }> {
  const resolved = await resolveLiveAddress(
    snapshot.inputAddress ?? snapshot.address ?? snapshot.mint,
  );
  if (!resolved.ok) {
    throw Object.assign(new Error(resolved.error.message), {
      code: resolved.error.code,
    });
  }
  const market = resolved.value;
  if (market.activeVenue !== "dbc" && market.activeVenue !== "damm-v2") {
    return buildGenericSession(snapshot);
  }
  const dbc = await getDbcClient();
  const connection = await ensureMainnet();
  let slot = 0;
  try {
    slot = await connection.getSlot();
  } catch {
    slot = 0;
  }

  let dbcConfig: DbcQuoteConfig;
  let dbcPool: DbcVirtualPool;
  let dammPool: SimSession["dammPool"];
  let activation: SimSession["activation"] = "timestamp";
  let dammFeeBps = 100;
  let compounding = false;
  let approximateDynamicFee = false;

  if (market.dbcPoolAddress && market.dbcConfigAddress) {
    const pool = await dbc.state.getPool(market.dbcPoolAddress);
    const config = await dbc.state.getPoolConfig(market.dbcConfigAddress);
    if (!pool || !config) {
      throw Object.assign(new Error("DBC pool or config could not be decoded."), {
        code: "unknown-mint",
      });
    }
    dbcConfig = poolConfigFromLive(config);
    dbcPool = liveDbcPool(pool);
    activation = config.activationType === 0 ? "slot" : "timestamp";
    dammFeeBps = config.migratedPoolFeeBps || 100;
    approximateDynamicFee = false;
    compounding = config.migratedCollectFeeMode === 2;
  } else {
    dbcConfig = {
      poolFees: {
        baseFee: {
          cliffFeeNumerator: dbcPoolSqrt(snapshot),
          firstFactor: 0,
          secondFactor: dbcPoolSqrt(snapshot),
          thirdFactor: dbcPoolSqrt(snapshot),
          baseFeeMode: 0,
        },
        dynamicFee: { initialized: 0, binStep: 0, variableFeeControl: 0 },
      },
      collectFeeMode: 0,
      sqrtStartPrice: dbcPoolSqrt(snapshot),
      migrationQuoteThreshold: dbcPoolSqrt(snapshot),
      migrationSqrtPrice: dbcPoolSqrt(snapshot),
      curve: [],
      enableFirstSwapWithMinFee: 0,
      quoteTokenFlag: 0,
      transferFeeFlag: 0,
      transferFeeBasisPoints: 0,
    };
    dbcPool = {
      poolState: {
        sqrtPrice: dbcPoolSqrt(snapshot),
        quoteReserve: dbcPoolSqrt(snapshot),
        activationPoint: dbcPoolSqrt(snapshot),
        hasSwap: 1,
        volatilityTracker: {
          volatilityAccumulator: dbcPoolSqrt(snapshot),
          volatilityReference: dbcPoolSqrt(snapshot),
          sqrtPriceReference: dbcPoolSqrt(snapshot),
          lastUpdateTimestamp: dbcPoolSqrt(snapshot),
        },
      },
    };
  }

  if (snapshot.pool.migrated && market.dammV2PoolAddress) {
    const damm = await getDammClient();
    const state = await damm.fetchPoolState(new PublicKey(market.dammV2PoolAddress));
    // The migrated pool can use a different clock from its original curve.
    activation = state.activationType === 0 ? "slot" : "timestamp";
    dammPool = cloneDammPool(state);
    compounding = state.collectFeeMode === 2;
    approximateDynamicFee = state.poolFees?.dynamicFee?.initialized === 1;
  }

  const session: SimSession = {
    mode: "live",
    dbcConfig,
    dbcPool,
    dammPool,
    migrated: snapshot.pool.migrated === true,
    curveComplete: snapshot.pool.migrated === true,
    baseDecimals: snapshot.decimals,
    quoteDecimals: snapshot.pool.quoteMint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" ? 6 : 9,
    totalSupplyAtoms: uiToAtoms(snapshot.supply, snapshot.decimals),
    baseSoldAtoms: BigInt(0),
    poolAddress: snapshot.pool.poolAddress,
    configAddress: snapshot.pool.configAddress ?? snapshot.pool.poolAddress,
    venue: snapshot.pool.migrated ? "damm-v2" : "dbc",
    quoteMethod: snapshot.pool.migrated ? "damm-v2" : "dbc",
    baseMint: snapshot.mint,
    quoteMint: snapshot.pool.quoteMint,
    dammV2PoolAddress: snapshot.pool.dammV2PoolAddress,
    holders: snapshot.holderGroups,
    soldByGroup: {},
    clockUnix: snapshot.fetchedAtUnix,
    elapsedSeconds: 0,
    currentSlot: slot,
    activation,
    dammFeeBps,
    approximateDynamicFee,
    compounding,
  };
  return { session, slot };
}

function dbcPoolSqrt(snapshot: LiveTokenSnapshot) {
  return new BN(snapshot.pool.sqrtPrice || "0", 10);
}

function uiAmountToAtoms(amount: string, decimals: number): bigint {
  const [whole, frac = ""] = expandExponent(String(amount ?? "").trim()).split(".");
  return (
    BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) +
    BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0")
  );
}

async function buildGenericSession(
  snapshot: LiveTokenSnapshot,
): Promise<{ session: SimSession; slot: number }> {
  let slot = 0;
  try {
    const connection = await ensureMainnet();
    slot = await connection.getSlot();
  } catch {
    slot = 0;
  }
  const quoteDecimals =
    snapshot.pool.quoteMint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
      ? 6
      : 9;
  const dummy = new BN(0);
  const session: SimSession = {
    mode: "live",
    dbcConfig: {
      poolFees: {
        baseFee: {
          cliffFeeNumerator: dummy,
          firstFactor: 0,
          secondFactor: dummy,
          thirdFactor: dummy,
          baseFeeMode: 0,
        },
        dynamicFee: { initialized: 0, binStep: 0, variableFeeControl: 0 },
      },
      collectFeeMode: 0,
      sqrtStartPrice: dummy,
      migrationQuoteThreshold: dummy,
      migrationSqrtPrice: dummy,
      curve: [],
      enableFirstSwapWithMinFee: 0,
      quoteTokenFlag: 0,
      transferFeeFlag: 0,
      transferFeeBasisPoints: 0,
    },
    dbcPool: {
      poolState: {
        sqrtPrice: dummy,
        quoteReserve: dummy,
        activationPoint: dummy,
        hasSwap: 1,
        volatilityTracker: {
          volatilityAccumulator: dummy,
          volatilityReference: dummy,
          sqrtPriceReference: dummy,
          lastUpdateTimestamp: dummy,
        },
      },
    },
    migrated: false,
    curveComplete: false,
    baseDecimals: snapshot.decimals,
    quoteDecimals,
    totalSupplyAtoms: uiToAtoms(snapshot.supply, snapshot.decimals),
    baseSoldAtoms: BigInt(0),
    poolAddress: snapshot.pool.poolAddress,
    configAddress: snapshot.pool.poolAddress,
    baseMint: snapshot.mint,
    quoteMint: snapshot.pool.quoteMint,
    holders: snapshot.holderGroups,
    soldByGroup: {},
    clockUnix: snapshot.fetchedAtUnix,
    elapsedSeconds: 0,
    currentSlot: slot,
    activation: "timestamp",
    dammFeeBps: 25,
    approximateDynamicFee: false,
    compounding: false,
    venue: "constant-product",
    quoteMethod: snapshot.quoteMethod ?? "constant-product",
    cpBaseReserveAtoms: uiAmountToAtoms(snapshot.pool.baseReserve, snapshot.decimals),
    cpQuoteReserveAtoms: uiAmountToAtoms(snapshot.pool.quoteReserve, quoteDecimals),
    cpFeeBps: snapshot.primaryPool?.dex === "pumpfun-curve" ? 100 : 25,
  };
  return { session, slot };
}

function expandExponent(value: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(value);
  if (!m) return value;
  const [, sign, int, frac = "", expText] = m;
  const exp = Number(expText);
  const digits = int + frac;
  const point = int.length + exp;
  let out: string;
  if (point <= 0) out = "0." + "0".repeat(-point) + digits;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = digits.slice(0, point) + "." + digits.slice(point);
  return sign + out;
}

function uiToAtoms(amount: string, decimals: number): bigint {
  // Tiny reserves can arrive in exponent form ("1e-9"); expand before parsing.
  const [whole, frac = ""] = expandExponent(String(amount ?? "").trim()).split(".");
  return (
    BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) +
    BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0")
  );
}

export async function loadLiveSession(
  address: string,
  candleIntervalSeconds = 300,
  candleLimit = 1000,
): Promise<LiveCacheEntry> {
  const loaded = await loadLiveSnapshot({
    address,
    candleIntervalSeconds,
    candleLimit,
  });
  if (!loaded.ok) {
    throw Object.assign(new Error(loaded.error.message), {
      code: loaded.error.code,
    });
  }
  let built: { session: SimSession; slot: number };
  try {
    const timed = await withDeadline(buildSession(loaded.value.snapshot), 1_500, null);
    if (!timed) throw new Error("Session rebuild timed out");
    built = timed;
  } catch {
    // The load response only needs the snapshot. If rebuilding the simulator
    // session fails (RPC timeout), keep the snapshot and reuse the last
    // session for this address when there is one.
    const previous = cachedLive(address) ?? cachedLive(loaded.value.snapshot.mint);
    if (previous) {
      built = { session: previous.session, slot: previous.slot };
    } else {
      // The HTTP load route only needs the snapshot. A session rebuild miss
      // must not turn a loaded pool into an error.
      built = await buildGenericSession(loaded.value.snapshot);
    }
  }
  const entry = {
    snapshot: loaded.value.snapshot,
    session: built.session,
    slot: built.slot,
  };
  remember(entry);
  return entry;
}

export function cachedLive(address: string): LiveCacheEntry | undefined {
  return pinned.get(address);
}

export async function pollLiveDisplay(
  req: PollLiveTokenRequest,
): Promise<DrydockResult<import("@/lib/live-token/types").LiveTokenPollValue>> {
  const pinnedLive = cachedLive(req.address);
  return pollLiveSnapshot({
    ...req,
    candleIntervalSeconds:
      req.candleIntervalSeconds ??
      pinnedLive?.snapshot.candleIntervalSeconds ??
      300,
    candleLimit: req.candleLimit ?? 1000,
  });
}

export async function subscribeLiveDisplay(
  req: SubscribeLiveTokenRequest,
  onSnapshot: (snapshot: LiveTokenSnapshot) => void,
): Promise<DrydockResult<LiveTokenSubscription>> {
  return subscribeLiveSnapshot(req, onSnapshot);
}

export type { LoadLiveTokenRequest };
