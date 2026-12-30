import "server-only";

import { PublicKey } from "@solana/web3.js";
import type { Coin, HistoryItem, HistoryStatus, TransactionKind } from "@/lib/contract";
import { sql } from "@/lib/db";
import { listHistory } from "@/lib/inspect/store";
import { assertDevnet, getConnection } from "@/lib/treasury";
import { ensurePracticeRecipients, type PracticeRecipient } from "@/lib/wallet/recipients";

const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

const HISTORY_KINDS = new Set<TransactionKind>([
  "fund",
  "launch",
  "buy",
  "sell",
  "transfer",
  "claim-fees",
  "create-config",
]);

const HISTORY_STATUSES = new Set<HistoryStatus>(["pending", "confirmed", "failed", "expired"]);

export type TokenBalance = {
  mint: string;
  amount: string;
};

export type WalletSnapshot = {
  wallet: string;
  solLamports: string;
  coins: Coin[];
  tokenBalances: TokenBalance[];
  practiceRecipients: PracticeRecipient[];
  history: HistoryItem[];
};

type CoinRow = {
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
  status: Coin["status"];
  created_at: Date | string;
};

export async function readWalletSnapshot(wallet: string): Promise<WalletSnapshot> {
  const connection = getConnection();
  await assertDevnet(connection);
  const owner = new PublicKey(wallet);
  const [lamports, practiceRecipients, coins, tokenBalances, history] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    ensurePracticeRecipients(wallet),
    listWalletCoins(wallet),
    readTokenBalances(connection, owner),
    listWalletHistory(wallet),
  ]);
  return {
    wallet,
    solLamports: String(lamports),
    coins,
    tokenBalances,
    practiceRecipients,
    history,
  };
}

async function listWalletCoins(wallet: string): Promise<Coin[]> {
  const rows = await sql<CoinRow>(
    `select id, mint, pool, config, creator, name, symbol, description,
            artwork_preset, preset_id, launch_signature, status, created_at
     from coins
     where creator = $1
     order by created_at desc`,
    [wallet],
  );
  return rows.map((row) => ({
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
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

async function readTokenBalances(
  connection: ReturnType<typeof getConnection>,
  owner: PublicKey,
): Promise<TokenBalance[]> {
  const accounts = await connection.getParsedTokenAccountsByOwner(owner, {
    programId: TOKEN_PROGRAM_ID,
  });
  const totals = new Map<string, bigint>();
  for (const account of accounts.value) {
    const parsed = parsedTokenAmount(account.account.data);
    if (!parsed) {
      continue;
    }
    totals.set(parsed.mint, (totals.get(parsed.mint) ?? BigInt(0)) + parsed.amount);
  }
  return [...totals.entries()].map(([mint, amount]) => ({
    mint,
    amount: amount.toString(),
  }));
}

async function listWalletHistory(wallet: string): Promise<HistoryItem[]> {
  const items = await listHistory(wallet);
  return items.flatMap((item) => {
    if (!HISTORY_KINDS.has(item.kind) || !HISTORY_STATUSES.has(item.status)) {
      return [];
    }
    return [
      {
        id: item.id,
        wallet: item.wallet,
        kind: item.kind,
        coinId: item.coinId,
        mint: item.mint,
        signature: item.signature,
        status: item.status,
        createdAt: item.createdAt,
      },
    ];
  });
}

function parsedTokenAmount(
  data: unknown,
): { mint: string; amount: bigint } | null {
  if (!data || typeof data !== "object" || !("parsed" in data)) {
    return null;
  }
  const parsed = (data as { parsed?: { info?: { mint?: unknown; tokenAmount?: { amount?: unknown } } } })
    .parsed;
  const mint = parsed?.info?.mint;
  const amount = parsed?.info?.tokenAmount?.amount;
  if (typeof mint !== "string" || typeof amount !== "string" || !/^[0-9]+$/.test(amount)) {
    return null;
  }
  return { mint, amount: BigInt(amount) };
}
