import {
  FALLBACK_MAINNET_RPC_URL,
  WRAPPED_SOL_MINT,
} from "./constants";
import { heliusRpcUrl, redactSecrets } from "@/lib/wallet-analytics/helius";
import { mainnetRpcUrls } from "./rpc";
import type { CandleTrade } from "./trade-candles";

const KEYLESS_PAGE_LIMIT = 5;
const HELIUS_PAGE_LIMIT = 10;
const PAGE_SIZE = 40;
const PARSE_CONCURRENCY = 5;
const KEYLESS_BUDGET_MS = 8_000;
const HELIUS_BUDGET_MS = 10_000;

interface TokenBalance {
  accountIndex?: number;
  mint?: string;
  owner?: string;
  uiTokenAmount?: { amount?: string; decimals?: number };
}

interface ParsedTx {
  blockTime?: number | null;
  meta?: {
    err?: unknown;
    preBalances?: number[];
    postBalances?: number[];
    preTokenBalances?: TokenBalance[];
    postTokenBalances?: TokenBalance[];
    logMessages?: string[] | null;
    loadedAddresses?: { writable?: string[]; readonly?: string[] };
  } | null;
  transaction?: {
    message?: {
      accountKeys?: Array<string | { pubkey?: string }>;
    };
  };
}

interface SignatureRow {
  signature: string;
  err: unknown;
  blockTime?: number | null;
}

export interface CurveSwapMarket {
  mint: string;
  pool: string;
  quoteMint: string;
  baseVault?: string;
  quoteVault?: string;
}

function accountKeys(tx: ParsedTx): string[] {
  const keys = (tx.transaction?.message?.accountKeys ?? []).map((key) =>
    typeof key === "string" ? key : (key.pubkey ?? ""),
  );
  const loaded = tx.meta?.loadedAddresses;
  return [
    ...keys,
    ...(loaded?.writable ?? []),
    ...(loaded?.readonly ?? []),
  ];
}

function tokenAmount(
  rows: TokenBalance[] | undefined,
  predicate: (row: TokenBalance) => boolean,
): { amount: bigint; decimals: number } {
  let amount = BigInt(0);
  let decimals = 0;
  for (const row of rows ?? []) {
    if (!predicate(row)) continue;
    amount += BigInt(row.uiTokenAmount?.amount ?? "0");
    decimals = row.uiTokenAmount?.decimals ?? decimals;
  }
  return { amount, decimals };
}

function uiAmount(amount: bigint, decimals: number): number {
  if (decimals <= 0) return Number(amount);
  return Number(amount) / 10 ** decimals;
}

function nativeDelta(tx: ParsedTx, address: string): bigint {
  const keys = accountKeys(tx);
  const index = keys.indexOf(address);
  if (index < 0) return BigInt(0);
  const pre = BigInt(tx.meta?.preBalances?.[index] ?? 0);
  const post = BigInt(tx.meta?.postBalances?.[index] ?? 0);
  return post - pre;
}

function vaultDelta(
  tx: ParsedTx,
  vault: string | undefined,
): { amount: bigint; decimals: number } | null {
  if (!vault) return null;
  const keys = accountKeys(tx);
  const index = keys.indexOf(vault);
  if (index < 0) return null;
  const pre = tokenAmount(tx.meta?.preTokenBalances, (row) => row.accountIndex === index);
  const post = tokenAmount(tx.meta?.postTokenBalances, (row) => row.accountIndex === index);
  return {
    amount: post.amount - pre.amount,
    decimals: post.decimals || pre.decimals,
  };
}

function ownerMintDelta(
  tx: ParsedTx,
  owner: string,
  mint: string,
): { amount: bigint; decimals: number } {
  const pre = tokenAmount(
    tx.meta?.preTokenBalances,
    (row) => row.owner === owner && row.mint === mint,
  );
  const post = tokenAmount(
    tx.meta?.postTokenBalances,
    (row) => row.owner === owner && row.mint === mint,
  );
  return {
    amount: post.amount - pre.amount,
    decimals: post.decimals || pre.decimals,
  };
}

function absBig(value: bigint): bigint {
  return value < BigInt(0) ? -value : value;
}

export function swapFromParsedTx(
  tx: ParsedTx | null | undefined,
  market: CurveSwapMarket,
  fallbackTime = 0,
): CandleTrade | null {
  if (!tx?.meta || tx.meta.err) {
    return null;
  }

  const vaultBase = vaultDelta(tx, market.baseVault);
  const vaultQuote = vaultDelta(tx, market.quoteVault);
  let baseDelta = vaultBase?.amount ?? BigInt(0);
  let quoteDelta = vaultQuote?.amount ?? BigInt(0);
  let baseDecimals = vaultBase?.decimals ?? 0;
  let quoteDecimals = vaultQuote?.decimals ?? 0;

  if (baseDelta === BigInt(0)) {
    const owners = new Set<string>([market.pool]);
    for (const row of [
      ...(tx.meta.preTokenBalances ?? []),
      ...(tx.meta.postTokenBalances ?? []),
    ]) {
      if (row.mint === market.mint && row.owner) {
        owners.add(row.owner);
      }
    }

    const feePayer = accountKeys(tx)[0] ?? "";
    let bestOwner = "";
    let bestBase = { amount: BigInt(0), decimals: 0 };
    const poolDelta = ownerMintDelta(tx, market.pool, market.mint);
    if (poolDelta.amount !== BigInt(0)) {
      bestOwner = market.pool;
      bestBase = poolDelta;
    } else {
      for (const owner of owners) {
        if (owner === feePayer) continue;
        const delta = ownerMintDelta(tx, owner, market.mint);
        if (absBig(delta.amount) > absBig(bestBase.amount)) {
          bestOwner = owner;
          bestBase = delta;
        }
      }
    }
    if (bestBase.amount === BigInt(0) || !bestOwner) {
      return null;
    }
    baseDelta = bestBase.amount;
    baseDecimals = bestBase.decimals;

    if (market.quoteMint === WRAPPED_SOL_MINT) {
      const wrapped = ownerMintDelta(tx, bestOwner, WRAPPED_SOL_MINT);
      const native = nativeDelta(tx, bestOwner === market.pool ? market.pool : bestOwner);
      const poolNative = nativeDelta(tx, market.pool);
      if (wrapped.amount !== BigInt(0)) {
        quoteDelta = wrapped.amount;
        quoteDecimals = wrapped.decimals || 9;
      } else if (native !== BigInt(0)) {
        quoteDelta = native;
        quoteDecimals = 9;
      } else {
        quoteDelta = poolNative;
        quoteDecimals = 9;
      }
    } else {
      const quoted = ownerMintDelta(tx, bestOwner, market.quoteMint);
      quoteDelta = quoted.amount;
      quoteDecimals = quoted.decimals;
    }
  } else if (quoteDelta === BigInt(0) && market.quoteMint === WRAPPED_SOL_MINT) {
    quoteDelta = nativeDelta(tx, market.pool);
    quoteDecimals = 9;
  }

  if (baseDelta === BigInt(0) || quoteDelta === BigInt(0)) {
    return null;
  }
  if (baseDelta > BigInt(0) === quoteDelta > BigInt(0)) {
    return null;
  }

  const baseUi = uiAmount(absBig(baseDelta), baseDecimals || 6);
  const quoteUi = uiAmount(absBig(quoteDelta), quoteDecimals || 9);
  if (!(baseUi > 0) || !(quoteUi > 0)) {
    return null;
  }
  const t = tx.blockTime && tx.blockTime > 0 ? tx.blockTime : fallbackTime;
  if (t <= 0) {
    return null;
  }
  return { t, price: quoteUi / baseUi, volumeQuote: quoteUi };
}

async function historyRpc<T>(method: string, params: unknown[]): Promise<T> {
  const helius = heliusRpcUrl();
  const urls = [
    ...(helius ? [helius] : []),
    FALLBACK_MAINNET_RPC_URL,
    ...mainnetRpcUrls(),
  ];
  let lastError: unknown;
  for (const url of [...new Set(urls)]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    try {
      const response = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "user-agent": "AftershockReadOnly/1.1",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`RPC ${method} HTTP ${response.status}.`);
        continue;
      }
      const body = (await response.json()) as {
        result?: T;
        error?: { message?: string };
      };
      if (body.error) {
        lastError = new Error(body.error.message || `RPC ${method} failed.`);
        continue;
      }
      return body.result as T;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  const message =
    lastError instanceof Error ? lastError.message : `RPC ${method} failed.`;
  throw new Error(redactSecrets(message));
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await worker(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => run()),
  );
  return out;
}

export async function loadCurveSwapTrades(
  market: CurveSwapMarket,
): Promise<CandleTrade[]> {
  const helius = Boolean(heliusRpcUrl());
  const deadline = Date.now() + (helius ? HELIUS_BUDGET_MS : KEYLESS_BUDGET_MS);
  const maxPages = helius ? HELIUS_PAGE_LIMIT : KEYLESS_PAGE_LIMIT;
  const trades: CandleTrade[] = [];
  let before: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    if (Date.now() >= deadline) break;
    const params: Record<string, unknown> = { limit: PAGE_SIZE };
    if (before) params.before = before;
    const signatures = await historyRpc<SignatureRow[]>("getSignaturesForAddress", [
      market.pool,
      params,
    ]);
    if (!signatures?.length) break;
    before = signatures[signatures.length - 1]?.signature;
    const usable = signatures.filter((row) => !row.err);
    const parsed = await mapPool(usable, PARSE_CONCURRENCY, async (row) => {
      if (Date.now() >= deadline) return null;
      try {
        const tx = await historyRpc<ParsedTx | null>("getTransaction", [
          row.signature,
          { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 },
        ]);
        return swapFromParsedTx(tx, market, row.blockTime ?? 0);
      } catch {
        return null;
      }
    });
    for (const trade of parsed) {
      if (trade) trades.push(trade);
    }
    if (signatures.length < PAGE_SIZE) break;
  }

  return trades;
}
