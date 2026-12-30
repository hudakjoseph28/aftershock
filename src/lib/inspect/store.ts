import "server-only";

import type { HistoryStatus, TransactionKind } from "@/lib/contract";
import { sql } from "@/lib/db";
import { isAddress, isSignature, shorten } from "@/lib/inspect/bytes";
import type { HistoryListItem, LabelContext } from "@/lib/inspect/types";

type HistoryRow = {
  id: string;
  wallet: string;
  kind: string;
  coin_id: string | null;
  mint: string | null;
  signature: string;
  status: string;
  created_at: Date | string;
};

type CoinRow = {
  id: string;
  mint: string;
  pool: string;
  symbol: string;
  creator: string;
};

type RecipientRow = {
  label: string;
  address: string;
};

type CacheRow = {
  raw: unknown;
  chain_status: string;
};

const KINDS = new Set<TransactionKind>([
  "fund",
  "launch",
  "buy",
  "sell",
  "transfer",
  "claim-fees",
  "create-config",
]);

const STATUSES = new Set<HistoryStatus>(["pending", "confirmed", "failed", "expired"]);

async function tableExists(name: string): Promise<boolean> {
  const rows = await sql<{ exists: boolean }>(
    `select exists (
       select 1 from information_schema.tables
       where table_schema = 'public' and table_name = $1
     ) as exists`,
    [name],
  );
  return Boolean(rows[0]?.exists);
}

function asKind(value: string): TransactionKind | null {
  return KINDS.has(value as TransactionKind) ? (value as TransactionKind) : null;
}

function asStatus(value: string): HistoryStatus {
  return STATUSES.has(value as HistoryStatus) ? (value as HistoryStatus) : "pending";
}

function titleFor(kind: TransactionKind): string {
  switch (kind) {
    case "fund":
      return "Got test SOL";
    case "launch":
      return "Launched coin";
    case "buy":
      return "Bought tokens";
    case "sell":
      return "Sold tokens";
    case "transfer":
      return "Sent tokens";
    case "claim-fees":
      return "Claimed creator fees";
    case "create-config":
      return "Created config";
  }
}

function grantStatus(status: string): HistoryStatus {
  if (status === "confirmed") return "confirmed";
  if (status === "failed") return "failed";
  return "pending";
}

function toItem(row: HistoryRow): HistoryListItem | null {
  const kind = asKind(row.kind);
  if (!kind || !isSignature(row.signature)) return null;
  return {
    id: row.id,
    wallet: row.wallet,
    kind,
    coinId: row.coin_id,
    mint: row.mint,
    signature: row.signature,
    status: asStatus(row.status),
    createdAt: new Date(row.created_at).toISOString(),
    title: titleFor(kind),
    shortSignature: shorten(row.signature, 4, 4),
  };
}

export async function listHistory(wallet: string): Promise<HistoryListItem[]> {
  if (!isAddress(wallet)) {
    return [];
  }
  const items: HistoryListItem[] = [];
  if (await tableExists("chain_transactions")) {
    const rows = await sql<HistoryRow>(
      `select id, wallet, kind, coin_id, mint, signature, status, created_at
       from chain_transactions
       where wallet = $1
       order by created_at desc
       limit 100`,
      [wallet],
    );
    for (const row of rows) {
      const item = toItem(row);
      if (item) items.push(item);
    }
  }
  if (await tableExists("faucet_grants")) {
    const grants = await sql<{
      wallet: string;
      signature: string | null;
      status: string;
      created_at: Date | string;
    }>(
      `select wallet, signature, status, created_at
       from faucet_grants
       where wallet = $1 and signature is not null`,
      [wallet],
    );
    const grant = grants[0];
    if (grant?.signature && isSignature(grant.signature) && !items.some((item) => item.signature === grant.signature)) {
      items.push({
        id: `fund-${wallet}`,
        wallet,
        kind: "fund",
        coinId: null,
        mint: null,
        signature: grant.signature,
        status: grantStatus(grant.status),
        createdAt: new Date(grant.created_at).toISOString(),
        title: titleFor("fund"),
        shortSignature: shorten(grant.signature, 4, 4),
      });
    }
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return items;
}

export async function findHistoryRow(
  wallet: string,
  signature: string,
): Promise<HistoryListItem | null> {
  const items = await listHistory(wallet);
  return items.find((item) => item.signature === signature) ?? null;
}

export async function findHistoryBySignature(signature: string): Promise<HistoryRow | null> {
  if (!isSignature(signature)) {
    return null;
  }
  if (await tableExists("chain_transactions")) {
    const rows = await sql<HistoryRow>(
      `select id, wallet, kind, coin_id, mint, signature, status, created_at
       from chain_transactions
       where signature = $1
       limit 1`,
      [signature],
    );
    if (rows[0]) return rows[0];
  }
  if (await tableExists("faucet_grants")) {
    const grants = await sql<{
      wallet: string;
      signature: string | null;
      status: string;
      created_at: Date | string;
    }>(
      `select wallet, signature, status, created_at
       from faucet_grants
       where signature = $1
       limit 1`,
      [signature],
    );
    const grant = grants[0];
    if (grant?.signature) {
      return {
        id: `fund-${grant.wallet}`,
        wallet: grant.wallet,
        kind: "fund",
        coin_id: null,
        mint: null,
        signature: grant.signature,
        status: grantStatus(grant.status),
        created_at: grant.created_at,
      };
    }
  }
  return null;
}

export async function updateHistoryStatus(
  wallet: string,
  signature: string,
  status: HistoryStatus,
): Promise<void> {
  if (!(await tableExists("chain_transactions"))) return;
  await sql(
    `update chain_transactions
     set status = $3
     where wallet = $1 and signature = $2`,
    [wallet, signature, status],
  );
}

export async function loadLabelContext(wallet: string | null, mint?: string | null): Promise<LabelContext> {
  const context: LabelContext = { you: wallet };
  if (wallet && (await tableExists("practice_recipients"))) {
    const recipients = await sql<RecipientRow>(
      `select label, address from practice_recipients where owner_wallet = $1`,
      [wallet],
    );
    for (const row of recipients) {
      if (!isAddress(row.address)) continue;
      const label = row.label.trim().toLowerCase();
      if (label === "alex") context.alex = row.address;
      if (label === "sam") context.sam = row.address;
    }
  }
  if (await tableExists("coins")) {
    const coins = mint && isAddress(mint)
      ? await sql<CoinRow>(
          `select id, mint, pool, symbol, creator from coins where mint = $1 limit 1`,
          [mint],
        )
      : wallet
        ? await sql<CoinRow>(
            `select id, mint, pool, symbol, creator from coins
             where creator = $1
             order by created_at desc
             limit 1`,
            [wallet],
          )
        : [];
    const coin = coins[0];
    if (coin) {
      context.mint = coin.mint;
      context.pool = coin.pool;
      context.ticker = coin.symbol || null;
    }
  }
  if (mint && isAddress(mint)) {
    context.mint = mint;
  }
  return context;
}

export async function readCachedTransaction(signature: string): Promise<unknown | null> {
  if (!(await tableExists("inspector_tx_cache"))) return null;
  const rows = await sql<CacheRow>(
    `select raw, chain_status from inspector_tx_cache where signature = $1`,
    [signature],
  );
  return rows[0]?.raw ?? null;
}

export async function writeCachedTransaction(
  signature: string,
  raw: unknown,
  chainStatus: string,
): Promise<void> {
  if (!(await tableExists("inspector_tx_cache"))) return;
  await sql(
    `insert into inspector_tx_cache (signature, raw, chain_status)
     values ($1, $2::jsonb, $3)
     on conflict (signature) do update set
       raw = excluded.raw,
       chain_status = excluded.chain_status,
       cached_at = now()`,
    [signature, JSON.stringify(raw), chainStatus],
  );
}
