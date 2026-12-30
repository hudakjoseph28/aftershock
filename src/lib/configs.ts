import "server-only";

import { randomBytes } from "node:crypto";
import {
  ActivationType,
  BaseFeeMode,
  buildCurve,
  buildCurveWithLiquidityWeights,
  CollectFeeMode,
  DynamicBondingCurveClient,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenDecimal,
  TokenType,
  validateConfigParameters,
  type BuildCurveParams,
  type BuildCurveWithLiquidityWeightsParams,
  type ConfigParameters,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { NATIVE_MINT } from "@solana/spl-token";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { sql } from "@/lib/db";
import {
  assertDevnet,
  getConnection,
  getTreasuryKeypair,
} from "@/lib/treasury";

export const SHARED_PRESET_IDS = ["simple", "anti-sniper", "steep", "layered"] as const;
export type SharedPresetId = (typeof SHARED_PRESET_IDS)[number];

export type SharedConfigRecord = {
  presetId: SharedPresetId;
  address: string | null;
  status: "pending" | "submitted" | "confirmed" | "failed";
  signature: string | null;
};

export type SharedConfigsStatus = {
  ready: boolean;
  status: "ready" | "creating" | "waiting-for-treasury" | "unavailable";
  message: string;
  configs: Record<SharedPresetId, string | null>;
  records: SharedConfigRecord[];
};

type ConfigRow = {
  preset_id: string;
  address: string | null;
  status: SharedConfigRecord["status"];
  signature: string | null;
  blockhash: string | null;
  last_valid_block_height: string | number | null;
  signed_tx: string | null;
  config_secret: string | null;
  last_error: string | null;
};

const CONFIG_RENT_BUFFER_LAMPORTS = 6_000_000;
const LOCK_NAME = "dbc-configs";
const LOCK_MS = 120_000;

const cache = globalThis as unknown as {
  sharedConfigsEnsure?: Promise<SharedConfigsStatus>;
};

export function isSharedPresetId(value: string): value is SharedPresetId {
  return (SHARED_PRESET_IDS as readonly string[]).includes(value);
}

export async function getSharedConfigs(): Promise<SharedConfigsStatus> {
  const records = await readConfigRecords();
  return summarize(records, await treasuryLamportsOrNull());
}

export async function getConfigAddress(presetId: SharedPresetId): Promise<string | null> {
  const status = await getSharedConfigs();
  return status.configs[presetId];
}

export async function ensureSharedConfigs(): Promise<SharedConfigsStatus> {
  cache.sharedConfigsEnsure ??= runEnsure().finally(() => {
    cache.sharedConfigsEnsure = undefined;
  });
  return cache.sharedConfigsEnsure;
}

async function runEnsure(): Promise<SharedConfigsStatus> {
  const connection = getConnection();
  await assertDevnet(connection);

  const existing = await reconcileStoredConfigs();
  if (existing.ready) {
    return existing;
  }

  const treasuryBalance = await treasuryLamportsOrNull();
  if (treasuryBalance === null) {
    return summarize(await readConfigRecords(), null, "unavailable", "Treasury is unavailable.");
  }

  const remaining = existing.records.filter((record) => record.status !== "confirmed").length;
  if (treasuryBalance < remaining * CONFIG_RENT_BUFFER_LAMPORTS) {
    return summarize(
      existing.records,
      treasuryBalance,
      "waiting-for-treasury",
      "Shared launch configs are waiting for the treasury to have enough devnet SOL.",
    );
  }

  const holder = randomBytes(16).toString("hex");
  const locked = await acquireLock(holder);
  if (!locked) {
    return summarize(
      await readConfigRecords(),
      treasuryBalance,
      "creating",
      "Shared launch configs are being created.",
    );
  }

  try {
    for (const presetId of SHARED_PRESET_IDS) {
      await ensureOneConfig(presetId);
    }
  } finally {
    await releaseLock(holder);
  }

  return reconcileStoredConfigs();
}

async function ensureOneConfig(presetId: SharedPresetId): Promise<void> {
  const connection = getConnection();
  await assertDevnet(connection);
  const treasury = await getTreasuryKeypair();
  const row = await readConfigRow(presetId);

  if (row?.address && (await configExistsOnChain(row.address))) {
    await markConfigConfirmed(presetId, row.address, row.signature);
    return;
  }

  if (row?.status === "submitted" && row.signed_tx && row.signature && row.blockhash && row.last_valid_block_height != null) {
    const outcome = await reconcileSignature(
      row.signature,
      Number(row.last_valid_block_height),
    );
    if (outcome === "confirmed") {
      if (row.address && (await configExistsOnChain(row.address))) {
        await markConfigConfirmed(presetId, row.address, row.signature);
        return;
      }
    } else if (outcome === "pending") {
      await rebroadcast(row.signed_tx);
      const again = await reconcileSignature(row.signature, Number(row.last_valid_block_height));
      if (again === "confirmed" && row.address && (await configExistsOnChain(row.address))) {
        await markConfigConfirmed(presetId, row.address, row.signature);
        return;
      }
      if (again === "pending") {
        return;
      }
    }
    if (row.address && (await configExistsOnChain(row.address))) {
      await markConfigConfirmed(presetId, row.address, row.signature);
      return;
    }
  }

  const configKeypair = row?.config_secret
    ? keypairFromStoredSecret(row.config_secret)
    : Keypair.generate();
  const address = configKeypair.publicKey.toBase58();

  await sql(
    `insert into dbc_configs (preset_id, address, status, config_secret, updated_at)
     values ($1, $2, 'pending', $3, now())
     on conflict (preset_id) do update set
       address = excluded.address,
       status = 'pending',
       config_secret = excluded.config_secret,
       last_error = null,
       updated_at = now()`,
    [presetId, address, JSON.stringify(Array.from(configKeypair.secretKey))],
  );

  const curveConfig = buildPresetConfig(presetId);
  validateConfigParameters(
    { ...curveConfig, leftoverReceiver: treasury.publicKey },
    { transferFeeParameters: null, feeClaimer: treasury.publicKey },
  );

  const client = new DynamicBondingCurveClient(connection, "confirmed");
  const tx = await client.partner.createConfig2({
    config: configKeypair.publicKey,
    feeClaimer: treasury.publicKey,
    leftoverReceiver: treasury.publicKey,
    payer: treasury.publicKey,
    quoteMint: NATIVE_MINT,
    transferFeeParameters: null,
    ...curveConfig,
  });

  const latest = await connection.getLatestBlockhash("confirmed");
  tx.feePayer = treasury.publicKey;
  tx.recentBlockhash = latest.blockhash;
  tx.sign(treasury, configKeypair);

  const signature = signatureOf(tx);
  const signedTx = Buffer.from(tx.serialize()).toString("base64");

  await sql(
    `update dbc_configs
     set status = 'submitted',
         signature = $2,
         blockhash = $3,
         last_valid_block_height = $4,
         signed_tx = $5,
         last_error = null,
         updated_at = now()
     where preset_id = $1`,
    [presetId, signature, latest.blockhash, latest.lastValidBlockHeight, signedTx],
  );

  try {
    await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "broadcast failed";
    if (!/already been processed|already processed/i.test(message)) {
      await sql(
        `update dbc_configs set last_error = $2, updated_at = now() where preset_id = $1`,
        [presetId, "config broadcast failed"],
      );
    }
  }

  const outcome = await waitForSignature(signature, latest.lastValidBlockHeight);
  if (outcome === "confirmed" && (await configExistsOnChain(address))) {
    await markConfigConfirmed(presetId, address, signature);
    return;
  }
  if (await configExistsOnChain(address)) {
    await markConfigConfirmed(presetId, address, signature);
  }
}

async function reconcileStoredConfigs(): Promise<SharedConfigsStatus> {
  for (const presetId of SHARED_PRESET_IDS) {
    const row = await readConfigRow(presetId);
    if (!row) {
      continue;
    }
    if (row.address && (await configExistsOnChain(row.address))) {
      if (row.status !== "confirmed") {
        await markConfigConfirmed(presetId, row.address, row.signature);
      }
      continue;
    }
    if (row.status === "confirmed") {
      await sql(
        `update dbc_configs
         set status = 'pending', confirmed_at = null, updated_at = now()
         where preset_id = $1`,
        [presetId],
      );
    }
  }
  const records = await readConfigRecords();
  return summarize(records, await treasuryLamportsOrNull());
}

async function readConfigRecords(): Promise<SharedConfigRecord[]> {
  const rows = await sql<ConfigRow>(
    `select preset_id, address, status, signature, blockhash, last_valid_block_height, signed_tx, config_secret, last_error
     from dbc_configs`,
  );
  const byId = new Map(rows.map((row) => [row.preset_id, row]));
  return SHARED_PRESET_IDS.map((presetId) => {
    const row = byId.get(presetId);
    return {
      presetId,
      address: row?.address ?? null,
      status: row?.status ?? "pending",
      signature: row?.signature ?? null,
    };
  });
}

async function readConfigRow(presetId: SharedPresetId): Promise<ConfigRow | null> {
  const rows = await sql<ConfigRow>(
    `select preset_id, address, status, signature, blockhash, last_valid_block_height, signed_tx, config_secret, last_error
     from dbc_configs where preset_id = $1`,
    [presetId],
  );
  return rows[0] ?? null;
}

async function markConfigConfirmed(
  presetId: SharedPresetId,
  address: string,
  signature: string | null,
): Promise<void> {
  await sql(
    `insert into dbc_configs (preset_id, address, status, signature, confirmed_at, updated_at, config_secret, signed_tx)
     values ($1, $2, 'confirmed', $3, now(), now(), null, null)
     on conflict (preset_id) do update set
       address = excluded.address,
       status = 'confirmed',
       signature = coalesce(excluded.signature, dbc_configs.signature),
       confirmed_at = now(),
       updated_at = now(),
       config_secret = null,
       signed_tx = null,
       last_error = null`,
    [presetId, address, signature],
  );
}

async function configExistsOnChain(address: string): Promise<boolean> {
  try {
    const connection = getConnection();
    await assertDevnet(connection);
    const client = new DynamicBondingCurveClient(connection, "confirmed");
    const config = await client.state.getPoolConfig(new PublicKey(address));
    return config !== null;
  } catch {
    return false;
  }
}

function summarize(
  records: SharedConfigRecord[],
  treasuryLamports: number | null,
  forcedStatus?: SharedConfigsStatus["status"],
  forcedMessage?: string,
): SharedConfigsStatus {
  const configs = Object.fromEntries(
    records.map((record) => [record.presetId, record.status === "confirmed" ? record.address : null]),
  ) as Record<SharedPresetId, string | null>;
  const ready = SHARED_PRESET_IDS.every((presetId) => Boolean(configs[presetId]));
  if (ready) {
    return {
      ready: true,
      status: "ready",
      message: "Shared launch configs are ready.",
      configs,
      records,
    };
  }
  if (forcedStatus && forcedMessage) {
    return { ready: false, status: forcedStatus, message: forcedMessage, configs, records };
  }
  const remaining = records.filter((record) => record.status !== "confirmed").length;
  if (treasuryLamports !== null && treasuryLamports < remaining * CONFIG_RENT_BUFFER_LAMPORTS) {
    return {
      ready: false,
      status: "waiting-for-treasury",
      message: "Shared launch configs are waiting for the treasury to have enough devnet SOL.",
      configs,
      records,
    };
  }
  const creating = records.some((record) => record.status === "submitted" || record.status === "pending");
  return {
    ready: false,
    status: creating ? "creating" : "unavailable",
    message: creating
      ? "Shared launch configs are being created."
      : "Shared launch configs are not ready.",
    configs,
    records,
  };
}

async function treasuryLamportsOrNull(): Promise<number | null> {
  try {
    const connection = getConnection();
    await assertDevnet(connection);
    const treasury = await getTreasuryKeypair();
    return await connection.getBalance(treasury.publicKey, "confirmed");
  } catch {
    return null;
  }
}

async function acquireLock(holder: string): Promise<boolean> {
  const rows = await sql<{ name: string }>(
    `insert into funding_locks (name, holder, expires_at)
     values ($1, $2, now() + ($3::text || ' milliseconds')::interval)
     on conflict (name) do update
       set holder = excluded.holder,
           expires_at = excluded.expires_at
       where funding_locks.expires_at < now()
     returning name`,
    [LOCK_NAME, holder, String(LOCK_MS)],
  );
  return rows.length > 0;
}

async function releaseLock(holder: string): Promise<void> {
  await sql(`delete from funding_locks where name = $1 and holder = $2`, [LOCK_NAME, holder]);
}

async function rebroadcast(signedTx: string): Promise<void> {
  const connection = getConnection();
  await assertDevnet(connection);
  try {
    await connection.sendRawTransaction(Buffer.from(signedTx, "base64"), {
      skipPreflight: true,
      preflightCommitment: "confirmed",
    });
  } catch {
    // Reconciliation checks the original signature next.
  }
}

async function waitForSignature(
  signature: string,
  lastValidBlockHeight: number,
): Promise<"confirmed" | "failed" | "pending"> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const outcome = await reconcileSignature(signature, lastValidBlockHeight);
    if (outcome !== "pending") {
      return outcome;
    }
    await sleep(750);
  }
  return "pending";
}

async function reconcileSignature(
  signature: string,
  lastValidBlockHeight: number,
): Promise<"confirmed" | "failed" | "pending"> {
  const connection = getConnection();
  await assertDevnet(connection);
  const statuses = await connection.getSignatureStatuses([signature], {
    searchTransactionHistory: true,
  });
  const status = statuses.value[0];
  if (status?.err) {
    return "failed";
  }
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
    return "confirmed";
  }
  const height = await connection.getBlockHeight("confirmed");
  if (height > lastValidBlockHeight && !status) {
    return "failed";
  }
  return "pending";
}

function signatureOf(tx: Transaction): string {
  const signature = tx.signature;
  if (!signature) {
    throw new Error("config transaction is unsigned");
  }
  return encodeSignature(signature);
}

function encodeSignature(signature: Buffer): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let zeros = 0;
  while (zeros < signature.length && signature[zeros] === 0) {
    zeros += 1;
  }
  const digits = [0];
  for (let i = zeros; i < signature.length; i += 1) {
    let carry = signature[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  return "1".repeat(zeros) + digits.reverse().map((digit) => alphabet[digit]).join("");
}

function keypairFromStoredSecret(secret: string): Keypair {
  const parsed: unknown = JSON.parse(secret);
  if (!Array.isArray(parsed) || parsed.length !== 64) {
    throw new Error("stored config secret is unreadable");
  }
  const bytes = Uint8Array.from(parsed, (value) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error("stored config secret is unreadable");
    }
    return value;
  });
  return Keypair.fromSecretKey(bytes);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function sharedBase(): Omit<BuildCurveParams, "percentageSupplyOnMigration" | "migrationQuoteThreshold"> {
  return {
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: TokenDecimal.SIX,
      tokenQuoteDecimal: TokenDecimal.NINE,
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: 100,
          endingFeeBps: 100,
          numberOfPeriod: 0,
          totalDuration: 0,
        },
      },
      dynamicFeeEnabled: false,
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: 100,
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      migrationFeeOption: MigrationFeeOption.FixedBps100,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    },
    liquidityDistribution: {
      partnerLiquidityPercentage: 0,
      partnerPermanentLockedLiquidityPercentage: 0,
      creatorLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: 100,
    },
    lockedVesting: {
      totalLockedVestingAmount: 0,
      numberOfVestingPeriod: 0,
      cliffUnlockAmount: 0,
      totalVestingDuration: 0,
      cliffDurationFromMigrationTime: 0,
    },
    activationType: ActivationType.Timestamp,
  };
}

export function buildPresetConfig(presetId: SharedPresetId): ConfigParameters {
  if (presetId === "layered") {
    const params: BuildCurveWithLiquidityWeightsParams = {
      ...sharedBase(),
      token: {
        ...sharedBase().token,
        leftover: 1_000_000,
      },
      fee: {
        ...sharedBase().fee,
        baseFeeParams: {
          baseFeeMode: BaseFeeMode.FeeSchedulerExponential,
          feeSchedulerParam: {
            startingFeeBps: 1000,
            endingFeeBps: 100,
            numberOfPeriod: 20,
            totalDuration: 40,
          },
        },
      },
      initialMarketCap: 0.04,
      migrationMarketCap: 0.7,
      liquidityWeights: [1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14],
    };
    return buildCurveWithLiquidityWeights(params);
  }

  const params: BuildCurveParams = {
    ...sharedBase(),
    percentageSupplyOnMigration: presetId === "steep" ? 10 : 20,
    migrationQuoteThreshold: 0.2,
  };

  if (presetId === "anti-sniper") {
    params.fee = {
      ...params.fee,
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: 2000,
          endingFeeBps: 100,
          numberOfPeriod: 19,
          totalDuration: 38,
        },
      },
    };
  }

  if (presetId === "steep") {
    params.fee = {
      ...params.fee,
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: 200,
          endingFeeBps: 200,
          numberOfPeriod: 0,
          totalDuration: 0,
        },
      },
    };
  }

  return buildCurve(params);
}
