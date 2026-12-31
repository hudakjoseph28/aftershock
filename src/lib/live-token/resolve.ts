import { PublicKey } from "@solana/web3.js";
import { withDeadline } from "@/lib/engine/deadline";
import {
  DAMM_V2_MIGRATION_FEE_ADDRESS,
  deriveDammV2PoolAddress,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { deriveCustomizablePoolAddress } from "@meteora-ag/cp-amm-sdk";
import {
  DAMM_V1_PROGRAM_ID,
  DAMM_V2_PROGRAM_ID,
  DBC_PROGRAM_ID,
  PUMPFUN_PROGRAM_ID,
  RESOLVE_CACHE_MS,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "./constants";
import { fail } from "./errors";
import { getDammClient, getDbcClient } from "./clients";
import { ensureMainnet, withRpcRetry } from "./rpc";
import type { DrydockResult, InputKind, QuoteMethod } from "./contract";
import type { ResolvedLiveMarket } from "./types";
import { isContractAddress, normalizeAddress } from "./address";
import { readCache, readFreshCache, writeCache } from "./cache";
import {
  dexscreenerTokenPools,
  discoverPools,
  dexscreenerSearch,
  lookupPair,
  mintFromPool,
  orientedPool,
  pickPrimaryPool,
  recoverCanonicalAddress,
  type DiscoveredPool,
} from "./discover";
import {
  readPumpfunCurveAccount,
  readPumpfunCurveForMint,
} from "./pumpfun";
import { pickQuoteMethod } from "./amm-quote";

const pendingResolve = new Map<string, Promise<DrydockResult<ResolvedLiveMarket>>>();

function unknown(message: string): DrydockResult<ResolvedLiveMarket> {
  return fail("unknown-address", message, "address");
}

function noPool(): DrydockResult<ResolvedLiveMarket> {
  return fail(
    "no-pool",
    "No pool or bonding curve found for this mint.",
    "address",
  );
}

const accountOwnerGlobal = globalThis as typeof globalThis & {
  __aftershockAccountOwnerCache?: Map<
    string,
    { owner: string; data: Buffer; fetchedAtMs: number }
  >;
};
const accountOwnerCache =
  accountOwnerGlobal.__aftershockAccountOwnerCache ??
  new Map<string, { owner: string; data: Buffer; fetchedAtMs: number }>();
accountOwnerGlobal.__aftershockAccountOwnerCache = accountOwnerCache;
const ACCOUNT_OWNER_CACHE_MS = 60_000;

async function accountOwner(address: string): Promise<{
  owner: string;
  data: Buffer;
} | null> {
  const cached = accountOwnerCache.get(address);
  if (cached && Date.now() - cached.fetchedAtMs <= ACCOUNT_OWNER_CACHE_MS) {
    return { owner: cached.owner, data: cached.data };
  }
  try {
    const info = await withRpcRetry(async () => {
      const live = await ensureMainnet();
      return live.getAccountInfo(new PublicKey(address));
    });
    if (!info) {
      return null;
    }
    const value = { owner: info.owner.toBase58(), data: info.data };
    accountOwnerCache.set(address, { ...value, fetchedAtMs: Date.now() });
    return value;
  } catch (error) {
    if (cached) {
      return { owner: cached.owner, data: cached.data };
    }
    throw error;
  }
}

async function confirmDammV2(address: string): Promise<boolean> {
  const account = await accountOwner(address);
  return account?.owner === DAMM_V2_PROGRAM_ID;
}

async function successorDammV2Pool(
  baseMint: string,
  quoteMint: PublicKey,
  migrationFeeOption: number,
): Promise<string | undefined> {
  if (migrationFeeOption === 6) {
    const custom = deriveCustomizablePoolAddress(
      new PublicKey(baseMint),
      quoteMint,
    ).toBase58();
    if (await confirmDammV2(custom)) {
      return custom;
    }
  }
  const config = DAMM_V2_MIGRATION_FEE_ADDRESS[migrationFeeOption];
  if (config) {
    const derived = deriveDammV2PoolAddress(
      config,
      new PublicKey(baseMint),
      quoteMint,
    ).toBase58();
    if (await confirmDammV2(derived)) {
      return derived;
    }
  }
  return undefined;
}

function poolRows(pools: DiscoveredPool[]) {
  return pools.map((pool) => ({
    poolAddress: pool.poolAddress,
    dex: pool.dex,
    quoteMint: pool.quoteMint,
    liquidityUsd: String(pool.liquidityUsd || 0),
  }));
}

async function resolveDbcPool(
  pastedAddress: string,
  poolAddress: string,
  inputKind: InputKind,
): Promise<DrydockResult<ResolvedLiveMarket> | null> {
  const pool = await withRpcRetry(async () => {
    const client = await getDbcClient();
    return client.state.getPool(poolAddress);
  });
  if (!pool) {
    return null;
  }
  const state = pool.poolState;
  const config = await withRpcRetry(async () => {
    const client = await getDbcClient();
    return client.state.getPoolConfig(state.config);
  });
  if (!config) {
    return unknown(`DBC config ${state.config.toBase58()} was not found.`);
  }

  const migrated = state.isMigrated === 1;
  if (migrated && config.migrationOption === 0) {
    return null;
  }

  let dammV2PoolAddress: string | undefined;
  if (config.migrationOption === 1) {
    dammV2PoolAddress = await successorDammV2Pool(
      state.baseMint.toBase58(),
      config.quoteMint,
      config.migrationFeeOption,
    );
  }

  if (migrated) {
    if (!dammV2PoolAddress) {
      return null;
    }
    return {
      ok: true,
      value: {
        pastedAddress,
        inputAddress: pastedAddress,
        inputKind,
        mint: state.baseMint.toBase58(),
        dbcPoolAddress: poolAddress,
        dbcConfigAddress: state.config.toBase58(),
        dammV2PoolAddress,
        activePoolAddress: dammV2PoolAddress,
        activeVenue: "damm-v2",
        migrated: true,
        creator: state.creator.toBase58(),
        baseVault: state.baseVault.toBase58(),
        quoteVault: state.quoteVault.toBase58(),
        quoteMint: config.quoteMint.toBase58(),
        quoteSymbol:
          config.quoteMint.toBase58() === USDC_MINT ? "USDC" : "SOL",
        dex: "meteora-damm-v2",
        quoteMethod: "damm-v2",
        sources: ["rpc"],
        pools: [],
      },
    };
  }

  return {
    ok: true,
    value: {
      pastedAddress,
      inputAddress: pastedAddress,
      inputKind,
      mint: state.baseMint.toBase58(),
      dbcPoolAddress: poolAddress,
      dbcConfigAddress: state.config.toBase58(),
      dammV2PoolAddress,
      activePoolAddress: poolAddress,
      activeVenue: "dbc",
      migrated: false,
      creator: state.creator.toBase58(),
      baseVault: state.baseVault.toBase58(),
      quoteVault: state.quoteVault.toBase58(),
      quoteMint: config.quoteMint.toBase58(),
      quoteSymbol: config.quoteMint.toBase58() === USDC_MINT ? "USDC" : "SOL",
      dex: "meteora-dbc",
      quoteMethod: "dbc",
      sources: ["rpc"],
      pools: [],
    },
  };
}

async function dbcPoolAddressForMint(mint: string): Promise<string | null> {
  try {
    const found = await withRpcRetry(async () => {
      const client = await getDbcClient();
      return client.state.getPoolByBaseMint(mint);
    });
    if (found) {
      return found.publicKey.toBase58();
    }
  } catch {
    // Indexed mint lookup can fail on a keyless RPC. Fall through to pool owners.
  }
  try {
    const pools = await dexscreenerTokenPools(mint);
    for (const pool of pools) {
      try {
        const owner = await accountOwner(pool.poolAddress);
        if (owner?.owner === DBC_PROGRAM_ID) {
          return pool.poolAddress;
        }
      } catch {
        // Try the next listed pool.
      }
    }
  } catch {
    return null;
  }
  return null;
}

async function tryDbcMint(
  pastedAddress: string,
  mint: string,
  inputKind: InputKind,
): Promise<DrydockResult<ResolvedLiveMarket> | null> {
  const poolAddress = await dbcPoolAddressForMint(mint);
  if (!poolAddress) {
    return null;
  }
  return resolveDbcPool(pastedAddress, poolAddress, inputKind);
}

async function tryDammV2Successor(
  pastedAddress: string,
  poolAddress: string,
): Promise<DrydockResult<ResolvedLiveMarket> | null> {
  try {
    const damm = await getDammClient();
    const pool = await damm.fetchPoolState(new PublicKey(poolAddress));
    const mintA = pool.tokenAMint.toBase58();
    const mintB = pool.tokenBMint.toBase58();
    const baseMint =
      mintB === WRAPPED_SOL_MINT || mintB === USDC_MINT
        ? mintA
        : mintA === WRAPPED_SOL_MINT || mintA === USDC_MINT
          ? mintB
          : mintA;
    const dbc = await tryDbcMint(pastedAddress, baseMint, "damm-v2-pool");
    if (!dbc || !dbc.ok) {
      return null;
    }
    if (dbc.value.migrated && dbc.value.dammV2PoolAddress === poolAddress) {
      return dbc;
    }
    if (!dbc.value.migrated) {
      return dbc;
    }
    return null;
  } catch {
    return null;
  }
}

async function mintIdentity(mint: string): Promise<{
  decimals: number;
  name?: string;
  symbol?: string;
} | null> {
  const parsed = await withRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getParsedAccountInfo(new PublicKey(mint));
  });
  const data = parsed.value?.data;
  if (
    !data ||
    typeof data !== "object" ||
    !("parsed" in data) ||
    (data as { parsed?: { type?: string; info?: { decimals?: number } } }).parsed
      ?.type !== "mint"
  ) {
    return null;
  }
  const decimals =
    (data as { parsed?: { info?: { decimals?: number } } }).parsed?.info
      ?.decimals ?? 0;
  return { decimals };
}

async function resolveGeneric(params: {
  pastedAddress: string;
  inputKind: InputKind;
  mint: string;
  pinnedPool?: string;
}): Promise<DrydockResult<ResolvedLiveMarket>> {
  const [identity, discovered, curve] = await Promise.all([
    mintIdentity(params.mint),
    discoverPools(params.mint),
    readPumpfunCurveForMint(params.mint).catch(() => null),
  ]);
  if (!identity) {
    return unknown("Address is not a Solana mint or pool.");
  }
  const sources = ["rpc", ...discovered.sources];
  let pools = discovered.pools;
  let pinned = params.pinnedPool
    ? pools.find((pool) => pool.poolAddress === params.pinnedPool)
    : undefined;
  if (params.pinnedPool && !pinned) {
    const looked = await lookupPair(params.pinnedPool);
    if (looked) {
      pinned = orientedPool(looked, params.mint);
      pools = [pinned, ...pools.filter((pool) => pool.poolAddress !== pinned!.poolAddress)];
      if (!sources.includes(looked.source)) sources.push(looked.source);
    }
  }

  if (curve && !curve.complete) {
    const curvePool: DiscoveredPool = {
      poolAddress: curve.curveAddress,
      dex: "pumpfun-curve",
      baseMint: params.mint,
      quoteMint: WRAPPED_SOL_MINT,
      quoteSymbol: "SOL",
      liquidityUsd: Number(curve.virtualSolReserves) / 1e9,
      source: "pumpfun-curve",
    };
    pools = [
      curvePool,
      ...pools.filter((pool) => pool.poolAddress !== curve.curveAddress),
    ];
    if (!sources.includes("pumpfun-curve")) sources.push("pumpfun-curve");
  }

  const primary =
    (params.pinnedPool && pinned) ||
    pickPrimaryPool(pools, params.pinnedPool) ||
    (curve && !curve.complete
      ? pools.find((pool) => pool.dex === "pumpfun-curve")
      : undefined);

  if (!primary) {
    return noPool();
  }

  const venue =
    primary.dex === "pumpfun" || primary.dex === "pumpfun-curve" || primary.dex === "pump-fun"
      ? "pumpfun-curve"
      : "generic";
  const hasReserves = Boolean(
    (primary.baseReserve && primary.quoteReserve) ||
      (curve && !curve.complete),
  );
  // Resolve only labels the method. Probing Jupiter here cost 1-3 upstream
  // calls per resolve; the actual sell quote still tries the aggregator first
  // and falls back to constant-product, and reports the method it used.
  const quoteMethod: QuoteMethod =
    venue === "pumpfun-curve" && !hasReserves ? "aggregator" : "aggregator";
  void pickQuoteMethod;
  void hasReserves;

  // Bags and other DBC launchpads show up on Dexscreener as dex "bags", not
  // "meteora", so the DBC scan was skipped and the curve was treated as a
  // generic AMM with zero reserves. The pool account owner settles it with one
  // getAccountInfo, without getProgramAccounts.
  if (venue === "generic") {
    try {
      const owner = await accountOwner(primary.poolAddress);
      if (owner?.owner === DBC_PROGRAM_ID) {
        const dbc = await resolveDbcPool(
          params.pastedAddress,
          primary.poolAddress,
          params.inputKind,
        );
        if (dbc?.ok) {
          dbc.value.decimals = identity.decimals;
          dbc.value.name = primary.baseName;
          dbc.value.symbol = primary.baseSymbol;
          return dbc;
        }
      }
      if (owner?.owner === DAMM_V2_PROGRAM_ID) {
        const successor = await tryDammV2Successor(
          params.pastedAddress,
          primary.poolAddress,
        );
        if (successor?.ok) {
          successor.value.decimals = identity.decimals;
          successor.value.name = primary.baseName;
          successor.value.symbol = primary.baseSymbol;
          return successor;
        }
      }
    } catch {
      // Keep the generic classification when the pool owner cannot be read.
    }
  }

  return {
    ok: true,
    value: {
      pastedAddress: params.pastedAddress,
      inputAddress: params.pastedAddress,
      inputKind: params.inputKind,
      mint: params.mint,
      activePoolAddress: primary.poolAddress,
      activeVenue: venue,
      migrated: null,
      quoteMint: primary.quoteMint,
      quoteSymbol: primary.quoteSymbol,
      dex: venue === "pumpfun-curve" ? "pumpfun-curve" : primary.dex,
      quoteMethod,
      sources,
      pools: poolRows(pools),
      discoveredPrimary: primary,
      decimals: identity.decimals,
      name: primary.baseName,
      symbol: primary.baseSymbol,
    },
  };
}

/**
 * Dexscreener-first fallback for when mainnet RPC cannot answer (rate limits,
 * timeouts). One Dexscreener search identifies a mint or pair, including
 * lowercased share-URL addresses. Decimals come from the mint account when RPC
 * recovers, otherwise from the cache, otherwise from pump.fun's fixed 6.
 */
async function resolveViaDexscreener(
  trimmed: string,
): Promise<DrydockResult<ResolvedLiveMarket> | null> {
  const hit = await dexscreenerSearch(trimmed);
  if (!hit) return null;
  const mint = hit.kind === "pair" ? mintFromPool(hit.pool) : hit.pool.baseMint;
  const pools = hit.kind === "pair" ? [hit.pool] : hit.pools;
  const oriented = pools.map((pool) => orientedPool(pool, mint));
  const pinned = hit.kind === "pair" ? hit.pool.poolAddress : undefined;
  const primary = pickPrimaryPool(oriented, pinned) ?? oriented[0];
  if (!primary) return null;

  let decimals = decimalsByMintFallback.get(mint);
  if (decimals === undefined) {
    try {
      const identity = await mintIdentity(mint);
      if (identity) decimals = identity.decimals;
    } catch {
      // RPC still unavailable.
    }
  }
  if (decimals === undefined && mint.endsWith("pump")) decimals = 6;

  const inputKind: InputKind = hit.kind === "pair" ? "pair" : "mint";
  return {
    ok: true,
    value: {
      pastedAddress: trimmed,
      inputAddress: trimmed,
      inputKind,
      mint,
      activePoolAddress: pinned ?? primary.poolAddress,
      activeVenue: "generic",
      migrated: null,
      quoteMint: primary.quoteMint,
      quoteSymbol: primary.quoteSymbol,
      dex: primary.dex,
      quoteMethod: "aggregator",
      sources: ["dexscreener"],
      pools: poolRows(oriented),
      discoveredPrimary: primary,
      decimals,
      name: primary.baseName,
      symbol: primary.baseSymbol,
    },
  };
}

const decimalsByMintFallback = new Map<string, number>();

async function canonicalize(raw: string): Promise<string | null> {
  const address = normalizeAddress(raw);
  if (!isContractAddress(address)) {
    return null;
  }
  try {
    const account = await accountOwner(address);
    if (account) {
      return address;
    }
  } catch {
    // Try case recovery below.
  }
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) {
    const recovered = await recoverCanonicalAddress(address);
    if (recovered) return recovered;
  } else {
    const recovered = await recoverCanonicalAddress(address);
    if (recovered) return recovered;
  }
  return address;
}

async function classifyAndResolve(
  pastedAddress: string,
): Promise<DrydockResult<ResolvedLiveMarket>> {
  let account;
  try {
    await ensureMainnet();
    account = await accountOwner(pastedAddress);
  } catch (error) {
    return fail(
      "invalid-request",
      error instanceof Error ? error.message : "Mainnet RPC read failed.",
      "address",
    );
  }

  if (!account) {
    const pair = await lookupPair(pastedAddress);
    if (pair) {
      const mint = mintFromPool(pair);
      return resolveGeneric({
        pastedAddress,
        inputKind: "pair",
        mint,
        pinnedPool: pair.poolAddress,
      });
    }
    return unknown("Address is not a Solana mint or pool.");
  }

  if (account.owner === DBC_PROGRAM_ID) {
    const client = await getDbcClient();
    const pool = await client.state.getPool(pastedAddress);
    if (pool) {
      const dbc = await resolveDbcPool(pastedAddress, pastedAddress, "dbc-pool");
      if (dbc) return dbc;
      return resolveGeneric({
        pastedAddress,
        inputKind: "dbc-pool",
        mint: pool.poolState.baseMint.toBase58(),
        pinnedPool: pastedAddress,
      });
    }
    const config = await client.state.getPoolConfig(pastedAddress);
    if (!config) {
      return unknown("Address is not a Solana mint or pool.");
    }
    const pools = await client.state.getPoolsByConfig(pastedAddress);
    if (pools.length === 0) {
      return noPool();
    }
    if (pools.length > 1) {
      return fail(
        "invalid-request",
        "This DBC config has more than one pool. Paste the mint or pool address.",
        "address",
      );
    }
    const dbc = await resolveDbcPool(
      pastedAddress,
      pools[0].publicKey.toBase58(),
      "dbc-config",
    );
    if (dbc) return dbc;
    return resolveGeneric({
      pastedAddress,
      inputKind: "dbc-config",
      mint: pools[0].account.poolState.baseMint.toBase58(),
    });
  }

  if (account.owner === DAMM_V2_PROGRAM_ID) {
    const successor = await tryDammV2Successor(pastedAddress, pastedAddress);
    if (successor) return successor;
    const pair = await lookupPair(pastedAddress);
    if (pair) {
      return resolveGeneric({
        pastedAddress,
        inputKind: "damm-v2-pool",
        mint: mintFromPool(pair),
        pinnedPool: pastedAddress,
      });
    }
    try {
      const damm = await getDammClient();
      const pool = await damm.fetchPoolState(new PublicKey(pastedAddress));
      const mintA = pool.tokenAMint.toBase58();
      const mintB = pool.tokenBMint.toBase58();
      const mint =
        mintB === WRAPPED_SOL_MINT || mintB === USDC_MINT
          ? mintA
          : mintA === WRAPPED_SOL_MINT || mintA === USDC_MINT
            ? mintB
            : mintA;
      return resolveGeneric({
        pastedAddress,
        inputKind: "damm-v2-pool",
        mint,
        pinnedPool: pastedAddress,
      });
    } catch {
      return unknown("Address is not a Solana mint or pool.");
    }
  }

  if (account.owner === PUMPFUN_PROGRAM_ID) {
    const curve = await readPumpfunCurveAccount(pastedAddress);
    if (!curve) {
      return unknown("Address is not a Solana mint or pool.");
    }
    const pair = await lookupPair(pastedAddress);
    const mint = pair ? mintFromPool(pair) : undefined;
    if (!mint) {
      const discovered = pair ? [pair] : [];
      void discovered;
    }
    if (mint) {
      return resolveGeneric({
        pastedAddress,
        inputKind: "pumpfun-curve",
        mint,
        pinnedPool: pastedAddress,
      });
    }
    return unknown("Address is not a Solana mint or pool.");
  }

  if (
    account.owner === TOKEN_PROGRAM_ID ||
    account.owner === TOKEN_2022_PROGRAM_ID
  ) {
    const connection = await ensureMainnet();
    const parsed = await connection.getParsedAccountInfo(
      new PublicKey(pastedAddress),
    );
    const data = parsed.value?.data;
    if (
      !data ||
      typeof data !== "object" ||
      !("parsed" in data) ||
      (data as { parsed?: { type?: string } }).parsed?.type !== "mint"
    ) {
      return unknown("Address is not a Solana mint or pool.");
    }
    const dexPoolsPromise = dexscreenerTokenPools(pastedAddress).catch(
      () => [] as DiscoveredPool[],
    );
    const dexPools = await Promise.race([
      dexPoolsPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_500)),
    ]);
    // Max, for example, lists a small Meteora DLMM pool next to its main
    // PumpSwap pool, so judge by the deepest pool rather than any pool.
    const deepest = Array.isArray(dexPools)
      ? [...dexPools].sort((x, y) => y.liquidityUsd - x.liquidityUsd)[0]
      : undefined;
    const listedOffMeteora =
      Boolean(deepest) && !deepest!.dex.toLowerCase().includes("meteora");
    if (!listedOffMeteora) {
      const dbc = await tryDbcMint(pastedAddress, pastedAddress, "mint");
      if (dbc) return dbc;
    }
    return resolveGeneric({
      pastedAddress,
      inputKind: "mint",
      mint: pastedAddress,
    });
  }

  const pair = await lookupPair(pastedAddress);
  if (pair) {
    return resolveGeneric({
      pastedAddress,
      inputKind: account.owner === DAMM_V1_PROGRAM_ID ? "pair" : "pair",
      mint: mintFromPool(pair),
      pinnedPool: pair.poolAddress,
    });
  }

  return unknown("Address is not a Solana mint or pool.");
}

export async function resolveLiveAddress(
  rawAddress: string,
): Promise<DrydockResult<ResolvedLiveMarket>> {
  const trimmed = normalizeAddress(rawAddress);
  if (!trimmed) {
    return fail("invalid-request", "address is required", "address");
  }
  if (!isContractAddress(trimmed) && !isContractAddress(trimmed.toLowerCase()) && trimmed.length < 32) {
    return fail("invalid-request", "address is not a Solana account", "address");
  }

  const cacheKey = `resolve:v6c:${trimmed}`;
  const cached = readFreshCache<ResolvedLiveMarket>(cacheKey, RESOLVE_CACHE_MS);
  if (cached) {
    return { ok: true, value: cached.value };
  }
  const pending = pendingResolve.get(cacheKey);
  if (pending) {
    const stalePending = readCache<ResolvedLiveMarket>(cacheKey, 24 * 60 * 60_000);
    if (!stalePending) return pending;
    const joined = await withDeadline(pending, 6_000, null);
    if (joined?.ok) return joined;
    return { ok: true, value: stalePending.value };
  }

  const work = (async (): Promise<DrydockResult<ResolvedLiveMarket>> => {
    let resolved: DrydockResult<ResolvedLiveMarket>;
    try {
      resolved = await resolveViaRpc(trimmed);
    } catch (error) {
      resolved = fail(
        "invalid-request",
        error instanceof Error ? error.message : "Mainnet RPC read failed.",
        "address",
      );
    }
    if (!resolved.ok) {
      const fallback = await resolveViaDexscreener(trimmed).catch(() => null);
      if (fallback?.ok) {
        console.info(`[resolve] RPC path failed for ${trimmed}; used Dexscreener-first fallback`);
        resolved = fallback;
      }
    }
    if (!resolved.ok) {
      // RPC timed out or aborted: a previously resolved answer is better than
      // an error. Keep serving it while the next call retries upstream.
      const stale = readCache<ResolvedLiveMarket>(cacheKey, 24 * 60 * 60_000);
      if (stale) {
        resolved = { ok: true, value: stale.value };
      }
    }
    if (resolved.ok) {
      resolved.value.pastedAddress = trimmed;
      resolved.value.inputAddress = trimmed;
      if (resolved.value.decimals !== undefined) {
        decimalsByMintFallback.set(resolved.value.mint, resolved.value.decimals);
      }
      // Only cache complete answers for the full TTL. A fallback answer without
      // decimals is kept briefly so the next call can fill it in.
      if (resolved.value.decimals !== undefined || resolved.value.activeVenue !== "generic") {
        writeCache(cacheKey, resolved.value, "resolve");
      }
    }
    return resolved;
  })().finally(() => pendingResolve.delete(cacheKey));

  pendingResolve.set(cacheKey, work);
  const stale = readCache<ResolvedLiveMarket>(cacheKey, 24 * 60 * 60_000);
  if (!stale) {
    return work;
  }
  // A refresh that is slow upstream should not hold the caller: answer with
  // the last resolved market after 6s while the refresh keeps running.
  const refreshed = await withDeadline(work, 6_000, null);
  if (refreshed?.ok) return refreshed;
  return { ok: true, value: stale.value };
}

async function resolveViaRpc(
  trimmed: string,
): Promise<DrydockResult<ResolvedLiveMarket>> {
  {
    let canonical = trimmed;
    if (!isContractAddress(trimmed)) {
      const recovered = await recoverCanonicalAddress(trimmed);
      if (!recovered) {
        return fail("invalid-request", "address is not a Solana account", "address");
      }
      canonical = recovered;
    } else {
      const found = await canonicalize(trimmed);
      if (!found) {
        return unknown("Address is not a Solana mint or pool.");
      }
      canonical = found;
    }
    return classifyAndResolve(canonical);
  }
}

export async function resolveAddressIdentity(rawAddress: string) {
  return resolveLiveAddress(rawAddress);
}
