import { Connection, PublicKey } from "@solana/web3.js";
import {
  ensureMainnet,
  getSignaturesForAddress,
  withRpcRetry,
} from "@/lib/live-token/rpc";
import {
  fetchHeliusAddressTransactions,
  heliusConfigured,
  heliusRpcUrl,
  redactSecrets,
} from "./helius";
import {
  solTransfersFromHeliusTx,
  solTransfersFromParsedTx,
} from "./transfers";
import type { FundingFact, HistoryClient, SolTransfer, TraceStatus } from "./types";

const KEYLESS_SIG_LIMIT = 25;
const HELIUS_SIG_LIMIT = 60;
const KEYLESS_PARSE_LIMIT = 12;
const HELIUS_PARSE_LIMIT = 30;
const KEYLESS_FUNDING_SIGS = 40;
const HELIUS_FUNDING_PAGES = 6;

async function historyConnection(): Promise<{
  connection: Connection;
  heliusUsed: boolean;
}> {
  const url = heliusRpcUrl();
  if (url) {
    return { connection: new Connection(url, "confirmed"), heliusUsed: true };
  }
  return { connection: await ensureMainnet(), heliusUsed: false };
}

async function parsedTransfersForWallet(
  wallet: string,
  afterUnix: number,
): Promise<{ transfers: SolTransfer[]; status: TraceStatus }> {
  const { connection, heliusUsed } = await historyConnection();
  const sigLimit = heliusUsed ? HELIUS_SIG_LIMIT : KEYLESS_SIG_LIMIT;
  const parseLimit = heliusUsed ? HELIUS_PARSE_LIMIT : KEYLESS_PARSE_LIMIT;
  try {
    const signatures = heliusUsed
      ? await withRpcRetry(() =>
          connection.getSignaturesForAddress(new PublicKey(wallet), {
            limit: sigLimit,
          }),
        )
      : await getSignaturesForAddress(new PublicKey(wallet), {
          limit: sigLimit,
        });
    const recent = signatures.filter(
      (row) => (row.blockTime ?? 0) >= afterUnix - 5,
    );
    const transfers: SolTransfer[] = [];
    let parsed = 0;
    let failed = 0;
    for (const row of recent.slice(0, parseLimit)) {
      try {
        const tx = await withRpcRetry(async () => {
          const live = heliusUsed ? connection : await ensureMainnet();
          return live.getParsedTransaction(row.signature, {
            maxSupportedTransactionVersion: 0,
          });
        });
        transfers.push(...solTransfersFromParsedTx(tx, row.signature));
        parsed += 1;
      } catch {
        failed += 1;
      }
    }
    if (parsed === 0 && recent.length > 0) {
      return { transfers: [], status: "unknown" };
    }
    const truncated = recent.length > parseLimit || failed > 0;
    return {
      transfers,
      status: truncated ? "partial" : "complete",
    };
  } catch (error) {
    void redactSecrets(error instanceof Error ? error.message : "");
    return { transfers: [], status: "unknown" };
  }
}

async function heliusTransfersForWallet(
  wallet: string,
  afterUnix: number,
): Promise<{ transfers: SolTransfer[]; status: TraceStatus } | null> {
  if (!heliusConfigured()) return null;
  try {
    const rows = await fetchHeliusAddressTransactions(wallet, {
      limit: 100,
      "gte-time": Math.max(0, afterUnix - 5),
      "token-accounts": "balanceChanged",
    });
    const transfers = rows.flatMap(solTransfersFromHeliusTx);
    return {
      transfers,
      status: rows.length >= 100 ? "partial" : "complete",
    };
  } catch {
    return null;
  }
}

async function oldestSignatures(
  connection: Connection,
  wallet: string,
  pages: number,
  pageSize: number,
  heliusUsed: boolean,
): Promise<Array<{ signature: string; blockTime: number | null }>> {
  let before: string | undefined;
  let lastPage: Array<{ signature: string; blockTime: number | null }> = [];
  for (let page = 0; page < pages; page += 1) {
    const rows = heliusUsed
      ? await withRpcRetry(() =>
          connection.getSignaturesForAddress(new PublicKey(wallet), {
            limit: pageSize,
            before,
          }),
        )
      : await getSignaturesForAddress(new PublicKey(wallet), {
          limit: pageSize,
          before,
        });
    if (!rows.length) break;
    lastPage = rows.map((row) => ({
      signature: row.signature,
      blockTime: row.blockTime ?? null,
    }));
    before = rows[rows.length - 1]?.signature;
    if (rows.length < pageSize) {
      return lastPage;
    }
  }
  return [];
}

async function fundingFromHistory(wallet: string): Promise<FundingFact> {
  const unknown: FundingFact = {
    wallet,
    funder: null,
    txHash: null,
    solAmount: null,
    status: "unknown",
  };
  if (heliusConfigured()) {
    try {
      const rows = await fetchHeliusAddressTransactions(wallet, {
        limit: 100,
        "sort-order": "asc",
      });
      for (const tx of rows) {
        const incoming = solTransfersFromHeliusTx(tx).find(
          (row) => row.to === wallet && row.from !== wallet,
        );
        if (incoming) {
          return {
            wallet,
            funder: incoming.from,
            txHash: incoming.txHash,
            solAmount: incoming.solAmount,
            status: "known",
          };
        }
      }
    } catch {
      // Fall through to RPC paging.
    }
  }

  try {
    const { connection, heliusUsed } = await historyConnection();
    const pages = heliusUsed ? HELIUS_FUNDING_PAGES : 1;
    const pageSize = heliusUsed ? 1000 : KEYLESS_FUNDING_SIGS;
    const oldest = await oldestSignatures(
      connection,
      wallet,
      pages,
      pageSize,
      heliusUsed,
    );
    if (oldest.length === 0) {
      return unknown;
    }
    const chronological = [...oldest].reverse();
    for (const row of chronological.slice(0, heliusUsed ? 20 : 6)) {
      const tx = await withRpcRetry(async () => {
        const live = heliusUsed ? connection : await ensureMainnet();
        return live.getParsedTransaction(row.signature, {
          maxSupportedTransactionVersion: 0,
        });
      });
      const incoming = solTransfersFromParsedTx(tx, row.signature).find(
        (transfer) => transfer.to === wallet && transfer.from !== wallet,
      );
      if (incoming) {
        return {
          wallet,
          funder: incoming.from,
          txHash: incoming.txHash,
          solAmount: incoming.solAmount,
          status: "known",
        };
      }
    }
    return unknown;
  } catch {
    return unknown;
  }
}

export function createHistoryClient(): HistoryClient {
  const transferCache = new Map<string, { transfers: SolTransfer[]; status: TraceStatus }>();
  const fundingCache = new Map<string, FundingFact>();
  return {
    heliusUsed: heliusConfigured(),
    async listTransfersAfter(wallet, afterUnix) {
      const cacheKey = `${wallet}:${afterUnix}`;
      const cached = transferCache.get(cacheKey);
      if (cached) return cached;
      const helius = await heliusTransfersForWallet(wallet, afterUnix);
      const value = helius ?? (await parsedTransfersForWallet(wallet, afterUnix));
      transferCache.set(cacheKey, value);
      return value;
    },
    async firstFunding(wallet) {
      const cached = fundingCache.get(wallet);
      if (cached) return cached;
      const value = await fundingFromHistory(wallet);
      fundingCache.set(wallet, value);
      return value;
    },
  };
}
