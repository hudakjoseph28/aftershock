import { PublicKey } from "@solana/web3.js";
import { readFreshCache, writeCache } from "@/lib/live-token/cache";
import {
  ensureMainnet,
  fetchJson,
  getSignaturesForAddress,
  withRpcRetry,
} from "@/lib/live-token/rpc";
import type { FundingInput } from "./score";

const FUNDING_CACHE_MS = 10 * 60 * 1000;
const SIGNATURE_LIMIT = 1000;
const SIGNATURE_PAGES = 1;
const FRESH_HOP_MAX_SIGNATURES = 12;
const MAX_PARSED_FUNDING_TXS = 20;

/**
 * Verified mixer / privacy hop accounts. Empty until a source is confirmed.
 * An unmatched funder is scored as a normal wallet, not guessed as a mixer.
 */
export const KNOWN_MIXER_ADDRESSES = new Set<string>();

export interface FundingLookup {
  wallet: string;
  source: string | null;
  signatureCount: number | null;
  completeHistory: boolean;
}

interface ParsedIx {
  program?: string;
  programId?: string;
  parsed?: {
    type?: string;
    info?: {
      source?: string;
      destination?: string;
      lamports?: number;
      authority?: string;
    };
  };
}

function heliusKey(): string | null {
  const key = process.env.HELIUS_API_KEY?.trim();
  return key ? key : null;
}

async function signaturesFor(
  wallet: string,
): Promise<{ signatures: string[]; complete: boolean } | null> {
  try {
    const signatures: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < SIGNATURE_PAGES; page += 1) {
      const rows = await getSignaturesForAddress(new PublicKey(wallet), {
        limit: SIGNATURE_LIMIT,
        ...(before ? { before } : {}),
      });
      signatures.push(...rows.map((row) => row.signature));
      if (rows.length < SIGNATURE_LIMIT) {
        return { signatures, complete: true };
      }
      before = rows[rows.length - 1]?.signature;
    }
    return { signatures, complete: false };
  } catch {
    return null;
  }
}

function firstInboundSol(
  wallet: string,
  tx: {
    meta: { preBalances?: number[]; postBalances?: number[] } | null;
    transaction: {
      message: {
        accountKeys: Array<string | { pubkey: string }>;
        instructions?: ParsedIx[];
      };
    };
  },
): string | null {
  const keys = tx.transaction.message.accountKeys.map((key) => {
    if (typeof key === "string") return key;
    const pubkey = key.pubkey as string | { toBase58?: () => string };
    return typeof pubkey === "string" ? pubkey : pubkey.toBase58?.() ?? String(pubkey);
  });
  const index = keys.indexOf(wallet);
  if (index < 0 || !tx.meta?.preBalances || !tx.meta.postBalances) {
    return null;
  }
  const delta = (tx.meta.postBalances[index] ?? 0) - (tx.meta.preBalances[index] ?? 0);
  if (delta <= 0) return null;
  for (const ix of tx.transaction.message.instructions ?? []) {
    const parsed = ix.parsed;
    if (parsed?.type === "transfer" && parsed.info?.destination === wallet) {
      return parsed.info.source ?? null;
    }
  }
  let best: { source: string; drop: number } | null = null;
  for (let i = 0; i < keys.length; i += 1) {
    if (i === index) continue;
    const drop = (tx.meta.preBalances[i] ?? 0) - (tx.meta.postBalances[i] ?? 0);
    if (drop > 0 && (!best || drop > best.drop)) {
      best = { source: keys[i]!, drop };
    }
  }
  return best?.source ?? null;
}

async function fundingFromHelius(wallet: string): Promise<FundingLookup | null> {
  const key = heliusKey();
  if (!key) return null;
  try {
    const url = `https://api.helius.xyz/v0/addresses/${wallet}/transactions?api-key=${encodeURIComponent(key)}&limit=100`;
    const response = await fetchJson(url, { timeoutMs: 8_000 });
    if (response.status !== 200 || !Array.isArray(response.body)) {
      return null;
    }
    const rows = response.body as Array<{
      nativeTransfers?: Array<{ fromUserAccount?: string; toUserAccount?: string; amount?: number }>;
    }>;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const inbound = (rows[i]?.nativeTransfers ?? []).find(
        (row) => row.toUserAccount === wallet && (row.amount ?? 0) > 0,
      );
      if (inbound?.fromUserAccount) {
        return {
          wallet,
          source: inbound.fromUserAccount,
          signatureCount: rows.length,
          completeHistory: rows.length < 100,
        };
      }
    }
    return {
      wallet,
      source: null,
      signatureCount: rows.length,
      completeHistory: rows.length < 100,
    };
  } catch {
    return null;
  }
}

export async function lookupFunding(wallet: string): Promise<FundingLookup> {
  const cacheKey = `wallet-funding:${wallet}`;
  const fresh = readFreshCache<FundingLookup>(cacheKey, FUNDING_CACHE_MS);
  if (fresh) return fresh.value;

  const helius = await fundingFromHelius(wallet);
  if (helius?.source) {
    writeCache(cacheKey, helius, "helius-funding");
    return helius;
  }

  const history = await signaturesFor(wallet);
  if (!history) {
    const unknown: FundingLookup = {
      wallet,
      source: null,
      signatureCount: null,
      completeHistory: false,
    };
    return unknown;
  }
  if (!history.complete) {
    return {
      wallet,
      source: null,
      signatureCount: history.signatures.length,
      completeHistory: false,
    };
  }

  const oldestFirst = [...history.signatures].reverse();
  try {
    for (const signature of oldestFirst.slice(0, MAX_PARSED_FUNDING_TXS)) {
      const tx = await withRpcRetry(async () => {
        const connection = await ensureMainnet();
        return connection.getParsedTransaction(signature, {
          maxSupportedTransactionVersion: 0,
        });
      });
      if (!tx) continue;
      const source = firstInboundSol(wallet, tx as never);
      if (source) {
        const found: FundingLookup = {
          wallet,
          source,
          signatureCount: history.signatures.length,
          completeHistory: true,
        };
        writeCache(cacheKey, found, "rpc-funding");
        return found;
      }
    }
  } catch {
    // Fall through to unknown.
  }

  return {
    wallet,
    source: null,
    signatureCount: history.signatures.length,
    completeHistory: history.complete,
  };
}

export async function classifyFunding(args: {
  wallet: string;
  creator?: string;
  topHolders: Set<string>;
  mintBuyers: Set<string>;
  skipHop?: boolean;
}): Promise<FundingInput> {
  const lookup = await lookupFunding(args.wallet);
  if (!lookup.source) {
    return { status: "unknown" };
  }
  if (KNOWN_MIXER_ADDRESSES.has(lookup.source)) {
    return { status: "known", kind: "mixer", source: lookup.source };
  }
  if (args.creator && lookup.source === args.creator) {
    return { status: "known", kind: "creator", source: lookup.source };
  }
  if (args.topHolders.has(lookup.source) && lookup.source !== args.wallet) {
    return { status: "known", kind: "top-holder", source: lookup.source };
  }

  if (!args.skipHop) {
    const sourceLookup = await lookupFunding(lookup.source);
    const hopLooksFresh =
      (lookup.signatureCount ?? 99) <= FRESH_HOP_MAX_SIGNATURES &&
      args.mintBuyers.has(args.wallet) &&
      sourceLookup.completeHistory &&
      (sourceLookup.signatureCount ?? 99) <= FRESH_HOP_MAX_SIGNATURES;
    if (hopLooksFresh) {
      return { status: "known", kind: "fresh-hop", source: lookup.source };
    }
  }
  return { status: "known", kind: "other", source: lookup.source };
}
