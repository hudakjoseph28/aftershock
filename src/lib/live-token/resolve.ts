import { PublicKey } from "@solana/web3.js";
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
import { readFreshCache, writeCache } from "./cache";
import {
  discoverPools,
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

async function accountOwner(address: string): Promise<{
  owner: string;
  data: Buffer;
} | null> {
  const connection = await ensureMainnet();
  const info = await withRpcRetry(() =>
    connection.getAccountInfo(new PublicKey(address)),
  );
  if (!info) {
    return null;
  }
  return { owner: info.owner.toBase58(), data: info.data };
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
  const client = await getDbcClient();
  const pool = await withRpcRetry(() => client.state.getPool(poolAddress));
  if (!pool) {
    return null;
  }
  const state = pool.poolState;
  const config = await withRpcRetry(() =>
    client.state.getPoolConfig(state.config),
  );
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

async function tryDbcMint(
  pastedAddress: string,
  mint: string,
  inputKind: InputKind,
): Promise<DrydockResult<ResolvedLiveMarket> | null> {
  try {
    const client = await getDbcClient();
    const found = await withRpcRetry(() => client.state.getPoolByBaseMint(mint));
    if (!found) {
      return null;
    }
    return resolveDbcPool(pastedAddress, found.publicKey.toBase58(), inputKind);
  } catch {
    return null;
  }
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
  const connection = await ensureMainnet();
  const parsed = await withRpcRetry(() =>
    connection.getParsedAccountInfo(new PublicKey(mint)),
  );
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
  const identity = await mintIdentity(params.mint);
  if (!identity) {
    return unknown("Address is not a Solana mint or pool.");
  }

  const discovered = await discoverPools(params.mint);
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

  const curve = await readPumpfunCurveForMint(params.mint);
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
  const quoteMethod: QuoteMethod = await pickQuoteMethod({
    venue,
    mint: params.mint,
    quoteMint: primary.quoteMint,
    probeAtoms: BigInt(10) ** BigInt(Math.max(identity.decimals, 0)),
    hasReserves,
  });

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
    },
  };
}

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
    const dbc = await tryDbcMint(pastedAddress, pastedAddress, "mint");
    if (dbc) return dbc;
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

  const cacheKey = `resolve:v6:${trimmed}`;
  const cached = readFreshCache<ResolvedLiveMarket>(cacheKey, RESOLVE_CACHE_MS);
  if (cached) {
    return { ok: true, value: cached.value };
  }
  const pending = pendingResolve.get(cacheKey);
  if (pending) {
    return pending;
  }

  const work = (async (): Promise<DrydockResult<ResolvedLiveMarket>> => {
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
    const resolved = await classifyAndResolve(canonical);
    if (resolved.ok) {
      resolved.value.pastedAddress = trimmed;
      resolved.value.inputAddress = trimmed;
      writeCache(cacheKey, resolved.value, "resolve");
    }
    return resolved;
  })().finally(() => pendingResolve.delete(cacheKey));

  pendingResolve.set(cacheKey, work);
  return work;
}

export async function resolveAddressIdentity(rawAddress: string) {
  return resolveLiveAddress(rawAddress);
}
