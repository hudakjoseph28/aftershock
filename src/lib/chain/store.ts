import "server-only";

import { sql } from "@/lib/db";
import type { Coin, CoinStatus, PreparedTransactionPreview, TransactionKind } from "@/lib/contract";

export type CoinRow = {
  id: string;
  mint: string;
  pool: string;
  config: string;
  creator: string;
  name: string;
  symbol: string;
  description: string;
  artwork_preset: string;
  preset_id: string;
  launch_signature: string | null;
  status: CoinStatus;
  metadata_frozen: boolean;
  created_at: Date | string;
};

export type PreparedRow = {
  id: string;
  kind: TransactionKind;
  wallet: string;
  fee_payer: string;
  coin_id: string | null;
  mint: string | null;
  message_base64: string;
  message_hash: string;
  transaction_base64: string;
  blockhash: string;
  last_valid_block_height: string | number;
  preview: PreparedTransactionPreview | string;
  expected: Record<string, unknown> | string;
  status: string;
  signature: string | null;
  expires_at: Date | string;
  created_at: Date | string;
};

export type ChainTxRow = {
  id: string;
  wallet: string;
  kind: TransactionKind;
  coin_id: string | null;
  mint: string | null;
  signature: string;
  status: string;
  message_hash: string;
  blockhash: string;
  last_valid_block_height: string | number;
  expected: Record<string, unknown> | string;
  parsed: unknown;
  created_at: Date | string;
};

export function toCoin(row: CoinRow): Coin {
  return {
    id: row.id,
    mint: row.mint,
    pool: row.pool,
    config: row.config,
    creator: row.creator,
    name: row.name,
    symbol: row.symbol,
    description: row.description,
    artworkPreset: row.artwork_preset,
    presetId: row.preset_id,
    launchSignature: row.launch_signature,
    status: row.status,
    createdAt: toIso(row.created_at),
  };
}

export function parseJson<T>(value: T | string): T {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value;
}

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function insertCoin(row: Omit<CoinRow, "created_at" | "metadata_frozen" | "launch_signature">): Promise<void> {
  await sql(
    `insert into coins (
       id, mint, pool, config, creator, name, symbol, description,
       artwork_preset, preset_id, status
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      row.id,
      row.mint,
      row.pool,
      row.config,
      row.creator,
      row.name,
      row.symbol,
      row.description,
      row.artwork_preset,
      row.preset_id,
      row.status,
    ],
  );
}

export async function getCoinByMint(mint: string): Promise<CoinRow | null> {
  const rows = await sql<CoinRow>("select * from coins where mint = $1", [mint]);
  return rows[0] ?? null;
}

export async function getCoinById(id: string): Promise<CoinRow | null> {
  const rows = await sql<CoinRow>("select * from coins where id = $1", [id]);
  return rows[0] ?? null;
}

export async function countCreatorLaunches(creator: string): Promise<number> {
  const rows = await sql<{ count: string | number }>(
    `select count(*)::int as count
     from coins
     where creator = $1 and status in ('pending', 'confirmed')`,
    [creator],
  );
  return Number(rows[0]?.count ?? 0);
}

export async function markCoinConfirmed(mint: string, signature: string): Promise<void> {
  await sql(
    `update coins
     set status = 'confirmed', launch_signature = $2, metadata_frozen = true
     where mint = $1`,
    [mint, signature],
  );
}

export async function markCoinFailed(mint: string): Promise<void> {
  await sql(`update coins set status = 'failed' where mint = $1 and status = 'pending'`, [mint]);
}

export async function insertPrepared(row: {
  id: string;
  kind: TransactionKind;
  wallet: string;
  feePayer: string;
  coinId: string | null;
  mint: string | null;
  messageBase64: string;
  messageHash: string;
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  preview: PreparedTransactionPreview;
  expected: Record<string, unknown>;
  expiresAt: string;
}): Promise<void> {
  await sql(
    `insert into prepared_transactions (
       id, kind, wallet, fee_payer, coin_id, mint, message_base64, message_hash,
       transaction_base64, blockhash, last_valid_block_height, preview, expected, expires_at
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14)`,
    [
      row.id,
      row.kind,
      row.wallet,
      row.feePayer,
      row.coinId,
      row.mint,
      row.messageBase64,
      row.messageHash,
      row.transactionBase64,
      row.blockhash,
      row.lastValidBlockHeight,
      JSON.stringify(row.preview),
      JSON.stringify(row.expected),
      row.expiresAt,
    ],
  );
}

export async function getPrepared(id: string): Promise<PreparedRow | null> {
  const rows = await sql<PreparedRow>("select * from prepared_transactions where id = $1", [id]);
  return rows[0] ?? null;
}

export async function markPreparedSubmitted(id: string, signature: string): Promise<void> {
  await sql(
    `update prepared_transactions
     set status = 'submitted', signature = $2
     where id = $1`,
    [id, signature],
  );
}

export async function insertChainTx(row: {
  id: string;
  wallet: string;
  kind: TransactionKind;
  coinId: string | null;
  mint: string | null;
  signature: string;
  status: string;
  messageHash: string;
  blockhash: string;
  lastValidBlockHeight: number;
  expected: Record<string, unknown>;
}): Promise<void> {
  await sql(
    `insert into chain_transactions (
       id, wallet, kind, coin_id, mint, signature, status, message_hash,
       blockhash, last_valid_block_height, expected
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
     on conflict (signature) do nothing`,
    [
      row.id,
      row.wallet,
      row.kind,
      row.coinId,
      row.mint,
      row.signature,
      row.status,
      row.messageHash,
      row.blockhash,
      row.lastValidBlockHeight,
      JSON.stringify(row.expected),
    ],
  );
}

export async function getChainTx(signature: string): Promise<ChainTxRow | null> {
  const rows = await sql<ChainTxRow>("select * from chain_transactions where signature = $1", [signature]);
  return rows[0] ?? null;
}

export async function listMintTransactions(mint: string): Promise<ChainTxRow[]> {
  return sql<ChainTxRow>(
    `select * from chain_transactions
     where mint = $1
     order by created_at desc
     limit 50`,
    [mint],
  );
}

export async function updateChainTxStatus(
  signature: string,
  status: string,
  parsed: unknown,
): Promise<void> {
  await sql(
    `update chain_transactions
     set status = $2, parsed = $3::jsonb
     where signature = $1`,
    [signature, status, parsed == null ? null : JSON.stringify(parsed)],
  );
}
