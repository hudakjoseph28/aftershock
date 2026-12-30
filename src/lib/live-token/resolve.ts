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
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "./constants";
import { fail } from "./errors";
import { getDammClient, getDbcClient } from "./clients";
import { ensureMainnet, withRpcRetry } from "./rpc";
import type { DrydockResult } from "./contract";
import type { ResolvedLiveMarket } from "./types";
import { isContractAddress, normalizeAddress } from "./address";

function unsupported(message: string): DrydockResult<ResolvedLiveMarket> {
  return fail("not-dbc", message, "address");
}

function unknown(message: string): DrydockResult<ResolvedLiveMarket> {
  return fail("unknown-mint", message, "address");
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

async function resolveDbcPool(
  pastedAddress: string,
  poolAddress: string,
): Promise<DrydockResult<ResolvedLiveMarket>> {
  const client = await getDbcClient();
  const pool = await withRpcRetry(() => client.state.getPool(poolAddress));
  if (!pool) {
    return unknown(`No DBC pool at ${poolAddress}.`);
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
    return unsupported(
      "This token graduated to DAMM v1, which Drydock does not support.",
    );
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
      return unsupported(
        "This DBC pool is marked migrated, but no DAMM v2 successor pool was found on chain.",
      );
    }
    return {
      ok: true,
      value: {
        pastedAddress,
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
      },
    };
  }

  return {
    ok: true,
    value: {
      pastedAddress,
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
    },
  };
}

async function resolveMint(
  pastedAddress: string,
  mint: string,
): Promise<DrydockResult<ResolvedLiveMarket>> {
  const client = await getDbcClient();
  try {
    const found = await withRpcRetry(() => client.state.getPoolByBaseMint(mint));
    if (found) {
      return resolveDbcPool(pastedAddress, found.publicKey.toBase58());
    }
  } catch (error) {
    return unknown(
      error instanceof Error
        ? `Pool lookup is unavailable: ${error.message}`
        : "Pool lookup is unavailable.",
    );
  }

  try {
    const damm = await getDammClient();
    const pools = await damm.fetchPoolStatesByTokenMint(new PublicKey(mint));
    if (pools.length > 0) {
      return unsupported(
        "This mint has a DAMM v2 pool, but no Meteora DBC pool. Drydock loads a DBC pool or a DAMM v2 pool that a DBC launch migrated into.",
      );
    }
  } catch {
    // Public RPC often cannot scan DAMM pools. Fall through to the mint-only rejection.
  }

  return unsupported(
    "This mint is not a Meteora DBC base mint or a migrated DAMM v2 pool.",
  );
}

async function resolveDammV2(
  pastedAddress: string,
  poolAddress: string,
): Promise<DrydockResult<ResolvedLiveMarket>> {
  const damm = await getDammClient();
  const pool = await damm.fetchPoolState(new PublicKey(poolAddress));
  const mintA = pool.tokenAMint.toBase58();
  const mintB = pool.tokenBMint.toBase58();
  const baseMint =
    mintB === "So11111111111111111111111111111111111111112" ||
    mintB === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
      ? mintA
      : mintA === "So11111111111111111111111111111111111111112" ||
          mintA === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
        ? mintB
        : mintA;

  const client = await getDbcClient();
  let dbc;
  try {
    dbc = await withRpcRetry(() => client.state.getPoolByBaseMint(baseMint));
  } catch (error) {
    return unknown(
      error instanceof Error
        ? `Pool lookup is unavailable: ${error.message}`
        : "Pool lookup is unavailable.",
    );
  }
  if (!dbc) {
    return unsupported(
      "This DAMM v2 pool is not the migration successor of a Meteora DBC launch.",
    );
  }
  const resolved = await resolveDbcPool(pastedAddress, dbc.publicKey.toBase58());
  if (!resolved.ok) {
    return resolved;
  }
  if (
    resolved.value.migrated &&
    resolved.value.dammV2PoolAddress === poolAddress
  ) {
    return resolved;
  }
  if (!resolved.value.migrated) {
    return resolved;
  }
  return unsupported(
    "This DAMM v2 pool is not the DAMM v2 pool created by the DBC migration.",
  );
}

export async function resolveLiveAddress(
  rawAddress: string,
): Promise<DrydockResult<ResolvedLiveMarket>> {
  const address = normalizeAddress(rawAddress);
  if (!address) {
    return fail("invalid-request", "address is required", "address");
  }
  if (!isContractAddress(address)) {
    return fail("invalid-request", "address is not a Solana account", "address");
  }

  let account;
  try {
    await ensureMainnet();
    account = await accountOwner(address);
  } catch (error) {
    return fail(
      "invalid-request",
      error instanceof Error ? error.message : "Mainnet RPC read failed.",
      "address",
    );
  }
  if (!account) {
    return unknown(`No mainnet account at ${address}.`);
  }

  if (account.owner === DAMM_V1_PROGRAM_ID) {
    return unsupported("DAMM v1 pools are not supported.");
  }
  if (account.owner === DAMM_V2_PROGRAM_ID) {
    return resolveDammV2(address, address);
  }
  if (account.owner === DBC_PROGRAM_ID) {
    const client = await getDbcClient();
    const pool = await client.state.getPool(address);
    if (pool) {
      return resolveDbcPool(address, address);
    }
    const config = await client.state.getPoolConfig(address);
    if (!config) {
      return unsupported("This DBC account is neither a pool nor a config.");
    }
    if (config.migrationOption === 0) {
      const pools = await client.state.getPoolsByConfig(address);
      const migrated = pools.some((row) => row.account.poolState.isMigrated === 1);
      if (migrated) {
        return unsupported(
          "This DBC config graduated to DAMM v1, which Drydock does not support.",
        );
      }
    }
    const pools = await client.state.getPoolsByConfig(address);
    if (pools.length === 0) {
      return unknown(`DBC config ${address} has no pools.`);
    }
    if (pools.length > 1) {
      return fail(
        "invalid-request",
        "This DBC config has more than one pool. Paste the mint or pool address.",
        "address",
      );
    }
    return resolveDbcPool(address, pools[0].publicKey.toBase58());
  }
  if (
    account.owner === TOKEN_PROGRAM_ID ||
    account.owner === TOKEN_2022_PROGRAM_ID
  ) {
    const connection = await ensureMainnet();
    const parsed = await connection.getParsedAccountInfo(new PublicKey(address));
    const data = parsed.value?.data;
    if (
      !data ||
      typeof data !== "object" ||
      !("parsed" in data) ||
      (data as { parsed?: { type?: string } }).parsed?.type !== "mint"
    ) {
      return unsupported("This token account is not a mint.");
    }
    return resolveMint(address, address);
  }

  return unsupported(
    "This address is not a Meteora DBC pool, DBC config, mint, or migrated DAMM v2 pool.",
  );
}
