import "server-only";

import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import {
  DEVNET_CLUSTER,
  DEVNET_GENESIS_HASH,
  DEVNET_RPC_URL,
  type TreasuryStatus,
} from "@/lib/contract";
import { sql } from "@/lib/db";

type TreasuryRow = {
  public_key: string;
  secret_key: string;
};

const cache = globalThis as unknown as {
  treasuryKeypair?: Keypair;
  treasuryReady?: Promise<void>;
};

export function rpcUrl(): string {
  const configured = process.env.SOLANA_RPC_URL?.trim() ?? "";
  return configured === "" ? DEVNET_RPC_URL : configured;
}

export function getConnection(): Connection {
  return new Connection(rpcUrl(), "confirmed");
}

export async function assertDevnet(connection: Connection = getConnection()): Promise<string> {
  const genesisHash = await connection.getGenesisHash();
  if (genesisHash !== DEVNET_GENESIS_HASH) {
    throw new Error("RPC genesis hash is not Solana devnet");
  }
  return genesisHash;
}

export async function ensureTreasury(): Promise<void> {
  cache.treasuryReady ??= createTreasuryIfMissing().catch((error: unknown) => {
    cache.treasuryReady = undefined;
    throw error;
  });
  await cache.treasuryReady;
}

export async function getTreasuryKeypair(): Promise<Keypair> {
  await ensureTreasury();
  if (cache.treasuryKeypair) {
    return cache.treasuryKeypair;
  }
  const row = await readTreasuryRow();
  if (!row) {
    throw new Error("treasury is missing");
  }
  const keypair = keypairFromStoredSecret(row.secret_key);
  if (keypair.publicKey.toBase58() !== row.public_key) {
    throw new Error("stored treasury public key does not match");
  }
  cache.treasuryKeypair = keypair;
  return keypair;
}

export async function getTreasuryAddress(): Promise<string> {
  await ensureTreasury();
  const row = await readTreasuryRow();
  if (!row) {
    throw new Error("treasury is missing");
  }
  return row.public_key;
}

export async function getTreasuryStatus(): Promise<TreasuryStatus> {
  const connection = getConnection();
  await assertDevnet(connection);
  const address = await getTreasuryAddress();
  const lamports = await connection.getBalance(new PublicKey(address), "confirmed");
  return {
    address,
    balanceLamports: String(lamports),
    balanceSol: formatSol(lamports),
    cluster: DEVNET_CLUSTER,
  };
}

async function createTreasuryIfMissing(): Promise<void> {
  const existing = await readTreasuryRow();
  if (existing) {
    validateStoredTreasury(existing);
    return;
  }
  const keypair = Keypair.generate();
  const secret = JSON.stringify(Array.from(keypair.secretKey));
  await sql(
    `insert into treasury_keys (id, public_key, secret_key)
     values (1, $1, $2)
     on conflict (id) do nothing`,
    [keypair.publicKey.toBase58(), secret],
  );
  const stored = await readTreasuryRow();
  if (!stored) {
    throw new Error("treasury was not stored");
  }
  validateStoredTreasury(stored);
}

async function readTreasuryRow(): Promise<TreasuryRow | null> {
  const rows = await sql<TreasuryRow>(
    "select public_key, secret_key from treasury_keys where id = 1",
  );
  return rows[0] ?? null;
}

function validateStoredTreasury(row: TreasuryRow): void {
  const keypair = keypairFromStoredSecret(row.secret_key);
  if (keypair.publicKey.toBase58() !== row.public_key) {
    throw new Error("stored treasury public key does not match");
  }
}

function keypairFromStoredSecret(secret: string): Keypair {
  let parsed: unknown;
  try {
    parsed = JSON.parse(secret);
  } catch {
    throw new Error("stored treasury secret is unreadable");
  }
  if (!Array.isArray(parsed) || parsed.length !== 64) {
    throw new Error("stored treasury secret is unreadable");
  }
  const bytes = Uint8Array.from(parsed, (value) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error("stored treasury secret is unreadable");
    }
    return value;
  });
  return Keypair.fromSecretKey(bytes);
}

function formatSol(lamports: number): string {
  const whole = Math.trunc(lamports / LAMPORTS_PER_SOL);
  const fraction = String(lamports % LAMPORTS_PER_SOL).padStart(9, "0").replace(/0+$/, "");
  return fraction === "" ? String(whole) : `${whole}.${fraction}`;
}
