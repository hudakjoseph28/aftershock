import {
  DEXSCREENER_PAIR_BASE,
  DEXSCREENER_TOKEN_BASE,
  GECKO_POOL_BASE,
  GECKO_TOKEN_POOLS_BASE,
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "./constants";
import { asNumber, asRecord, asString, fetchJsonRetry } from "./http";

export interface DiscoveredPool {
  poolAddress: string;
  dex: string;
  baseMint: string;
  quoteMint: string;
  baseName?: string;
  baseSymbol?: string;
  quoteName?: string;
  quoteSymbol?: string;
  liquidityUsd: number;
  priceNative?: string;
  baseReserve?: string;
  quoteReserve?: string;
  source: "dexscreener" | "geckoterminal" | "pumpfun-curve";
}

const SOL_OR_USDC = new Set([WRAPPED_SOL_MINT, USDC_MINT]);

function quoteSymbolOf(mint: string, symbol?: string): string | undefined {
  if (mint === WRAPPED_SOL_MINT) return "SOL";
  if (mint === USDC_MINT) return "USDC";
  return symbol;
}

function parseDexPair(row: unknown): DiscoveredPool | null {
  const pair = asRecord(row);
  if (!pair) return null;
  if (asString(pair.chainId) && asString(pair.chainId) !== "solana") {
    return null;
  }
  const poolAddress = asString(pair.pairAddress);
  const base = asRecord(pair.baseToken);
  const quote = asRecord(pair.quoteToken);
  const baseMint = asString(base?.address);
  const quoteMint = asString(quote?.address);
  if (!poolAddress || !baseMint || !quoteMint) {
    return null;
  }
  const liquidity = asRecord(pair.liquidity);
  return {
    poolAddress,
    dex: asString(pair.dexId) ?? "unknown",
    baseMint,
    quoteMint,
    baseName: asString(base?.name),
    baseSymbol: asString(base?.symbol),
    quoteName: asString(quote?.name),
    quoteSymbol: quoteSymbolOf(quoteMint, asString(quote?.symbol)),
    liquidityUsd: asNumber(liquidity?.usd) ?? 0,
    priceNative: asString(pair.priceNative) ?? asNumber(pair.priceNative)?.toString(),
    baseReserve:
      asNumber(liquidity?.base) !== undefined
        ? String(asNumber(liquidity?.base))
        : undefined,
    quoteReserve:
      asNumber(liquidity?.quote) !== undefined
        ? String(asNumber(liquidity?.quote))
        : undefined,
    source: "dexscreener",
  };
}

function geckoMint(id: unknown): string | undefined {
  const text = asString(id);
  if (!text) return undefined;
  return text.startsWith("solana_") ? text.slice("solana_".length) : text;
}

function parseGeckoPool(row: unknown): DiscoveredPool | null {
  const item = asRecord(row);
  const attributes = asRecord(item?.attributes);
  const relationships = asRecord(item?.relationships);
  const poolAddress = asString(attributes?.address);
  const baseMint = geckoMint(asRecord(asRecord(relationships?.base_token)?.data)?.id);
  const quoteMint = geckoMint(
    asRecord(asRecord(relationships?.quote_token)?.data)?.id,
  );
  const dex = asString(asRecord(asRecord(relationships?.dex)?.data)?.id) ?? "unknown";
  if (!poolAddress || !baseMint || !quoteMint) {
    return null;
  }
  const liquidityUsd = asNumber(attributes?.reserve_in_usd) ?? 0;
  const baseUsd = asNumber(attributes?.base_token_price_usd);
  const quoteUsd = asNumber(attributes?.quote_token_price_usd);
  const halfUsd = liquidityUsd > 0 ? liquidityUsd / 2 : 0;
  return {
    poolAddress,
    dex,
    baseMint,
    quoteMint,
    quoteSymbol: quoteSymbolOf(quoteMint),
    liquidityUsd,
    priceNative: asString(attributes?.base_token_price_quote_token),
    baseReserve:
      halfUsd > 0 && baseUsd && baseUsd > 0 ? String(halfUsd / baseUsd) : undefined,
    quoteReserve:
      halfUsd > 0 && quoteUsd && quoteUsd > 0
        ? String(halfUsd / quoteUsd)
        : undefined,
    source: "geckoterminal",
  };
}

const dexTokenMemo = new Map<string, { at: number; promise: Promise<DiscoveredPool[]> }>();
const DEX_TOKEN_MEMO_MS = 60_000;

export async function dexscreenerTokenPools(
  mint: string,
): Promise<DiscoveredPool[]> {
  const memo = dexTokenMemo.get(mint);
  if (memo && Date.now() - memo.at < DEX_TOKEN_MEMO_MS) {
    return memo.promise;
  }
  const promise = dexscreenerTokenPoolsUncached(mint).catch((error) => {
    dexTokenMemo.delete(mint);
    throw error;
  });
  dexTokenMemo.set(mint, { at: Date.now(), promise });
  return promise;
}

async function dexscreenerTokenPoolsUncached(
  mint: string,
): Promise<DiscoveredPool[]> {
  const response = await fetchJsonRetry(`${DEXSCREENER_TOKEN_BASE}/${mint}`, {
    timeoutMs: 4_000,
  });
  if (response.status !== 200) {
    return [];
  }
  const body = asRecord(response.body);
  const pairs = Array.isArray(body?.pairs) ? body.pairs : [];
  return pairs.map(parseDexPair).filter((row): row is DiscoveredPool => Boolean(row));
}

export async function dexscreenerPair(
  address: string,
): Promise<DiscoveredPool | null> {
  const response = await fetchJsonRetry(`${DEXSCREENER_PAIR_BASE}/${address}`, {
    timeoutMs: 4_000,
  });
  if (response.status !== 200) {
    return null;
  }
  const body = asRecord(response.body);
  const pairs = Array.isArray(body?.pairs) ? body.pairs : [];
  const first = pairs[0] ?? body?.pair;
  return parseDexPair(first);
}

export async function geckoTokenPools(mint: string): Promise<DiscoveredPool[]> {
  const response = await fetchJsonRetry(
    `${GECKO_TOKEN_POOLS_BASE}/${mint}/pools`,
    { timeoutMs: 4_000 },
  );
  if (response.status !== 200) {
    return [];
  }
  const body = asRecord(response.body);
  const rows = Array.isArray(body?.data) ? body.data : [];
  return rows
    .map(parseGeckoPool)
    .filter((row): row is DiscoveredPool => Boolean(row));
}

export async function geckoPool(address: string): Promise<DiscoveredPool | null> {
  const response = await fetchJsonRetry(`${GECKO_POOL_BASE}/${address}`, {
    timeoutMs: 4_000,
  });
  if (response.status !== 200) {
    return null;
  }
  const body = asRecord(response.body);
  return parseGeckoPool(body?.data);
}

export function mintFromPool(pool: DiscoveredPool, preferred?: string): string {
  if (preferred && (pool.baseMint === preferred || pool.quoteMint === preferred)) {
    return preferred;
  }
  if (SOL_OR_USDC.has(pool.quoteMint) && !SOL_OR_USDC.has(pool.baseMint)) {
    return pool.baseMint;
  }
  if (SOL_OR_USDC.has(pool.baseMint) && !SOL_OR_USDC.has(pool.quoteMint)) {
    return pool.quoteMint;
  }
  return pool.baseMint;
}

export function orientedPool(
  pool: DiscoveredPool,
  mint: string,
): DiscoveredPool {
  if (pool.baseMint === mint) {
    return pool;
  }
  if (pool.quoteMint === mint) {
    return {
      ...pool,
      baseMint: pool.quoteMint,
      quoteMint: pool.baseMint,
      baseName: pool.quoteName,
      baseSymbol: pool.quoteSymbol,
      quoteName: pool.baseName,
      quoteSymbol: quoteSymbolOf(pool.baseMint),
      baseReserve: pool.quoteReserve,
      quoteReserve: pool.baseReserve,
      priceNative:
        pool.priceNative && Number(pool.priceNative) > 0
          ? String(1 / Number(pool.priceNative))
          : pool.priceNative,
    };
  }
  return pool;
}

export function pickPrimaryPool(
  pools: DiscoveredPool[],
  pinned?: string,
): DiscoveredPool | undefined {
  if (pinned) {
    const match = pools.find((pool) => pool.poolAddress === pinned);
    if (match) return match;
  }
  const preferred = pools.filter(
    (pool) =>
      pool.quoteMint === WRAPPED_SOL_MINT || pool.quoteMint === USDC_MINT,
  );
  const ranked = (preferred.length > 0 ? preferred : pools)
    .slice()
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  return ranked[0];
}

export async function discoverPools(mint: string): Promise<{
  pools: DiscoveredPool[];
  sources: string[];
}> {
  const sources: string[] = [];
  let pools: DiscoveredPool[] = [];
  try {
    pools = await dexscreenerTokenPools(mint);
    if (pools.length > 0) sources.push("dexscreener");
  } catch {
    pools = [];
  }
  const dexHasQuotePool = pools.some(
    (pool) =>
      pool.quoteMint === WRAPPED_SOL_MINT || pool.quoteMint === USDC_MINT,
  );
  if (pools.length === 0 || !dexHasQuotePool) {
    try {
      const gecko = await geckoTokenPools(mint);
      if (gecko.length > 0) {
        sources.push("geckoterminal");
        pools = [...pools, ...gecko];
      }
    } catch {
      // Keep Dexscreener rows when GeckoTerminal is rate-limited.
    }
  }
  if (pools.length === 0) {
    try {
      const gecko = await geckoTokenPools(mint);
      if (gecko.length > 0) {
        sources.push("geckoterminal");
        pools = gecko;
      }
    } catch {
      // A second Gecko read covers a 429 on the first empty discovery.
    }
  }
  const oriented = pools.map((pool) => orientedPool(pool, mint));
  const seen = new Set<string>();
  const unique: DiscoveredPool[] = [];
  for (const pool of oriented) {
    if (seen.has(pool.poolAddress)) continue;
    seen.add(pool.poolAddress);
    unique.push(pool);
  }
  return { pools: unique, sources: sources.filter((s) => s !== "geckoterminal-skipped") };
}

export async function lookupPair(address: string): Promise<DiscoveredPool | null> {
  try {
    const dex = await dexscreenerPair(address);
    if (dex) return dex;
  } catch {
    // Fall through to GeckoTerminal.
  }
  try {
    return await geckoPool(address);
  } catch {
    return null;
  }
}

export async function recoverCanonicalAddress(
  raw: string,
): Promise<string | null> {
  const lower = raw.toLowerCase();
  try {
    const pools = await dexscreenerTokenPools(raw);
    for (const pool of pools) {
      if (pool.baseMint.toLowerCase() === lower) return pool.baseMint;
      if (pool.quoteMint.toLowerCase() === lower) return pool.quoteMint;
      if (pool.poolAddress.toLowerCase() === lower) return pool.poolAddress;
    }
  } catch {
    // Continue.
  }
  try {
    const pair = await lookupPair(raw);
    if (pair) {
      if (pair.poolAddress.toLowerCase() === lower) return pair.poolAddress;
      if (pair.baseMint.toLowerCase() === lower) return pair.baseMint;
      if (pair.quoteMint.toLowerCase() === lower) return pair.quoteMint;
    }
  } catch {
    // Continue.
  }
  try {
    const gecko = await geckoTokenPools(raw);
    for (const pool of gecko) {
      if (pool.baseMint.toLowerCase() === lower) return pool.baseMint;
      if (pool.quoteMint.toLowerCase() === lower) return pool.quoteMint;
      if (pool.poolAddress.toLowerCase() === lower) return pool.poolAddress;
    }
  } catch {
    return null;
  }
  return null;
}

export interface DexscreenerSearchHit {
  kind: "pair" | "mint";
  pool: DiscoveredPool;
  pools: DiscoveredPool[];
}

/**
 * One Dexscreener search call that works for a mint OR a pair address, including
 * lowercased share-URL addresses. Used as the fast path when RPC is slow.
 */
export async function dexscreenerSearch(
  address: string,
): Promise<DexscreenerSearchHit | null> {
  const lower = address.toLowerCase();
  try {
    const response = await fetchJsonRetry(
      `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(address)}`,
      { timeoutMs: 4_000 },
      1,
    );
    if (response.status !== 200) return null;
    const body = asRecord(response.body);
    const rows = Array.isArray(body?.pairs) ? body.pairs : [];
    const pools = rows
      .map(parseDexPair)
      .filter((row): row is DiscoveredPool => Boolean(row));
    const asPair = pools.find((pool) => pool.poolAddress.toLowerCase() === lower);
    if (asPair) return { kind: "pair", pool: asPair, pools: [asPair] };
    const asBase = pools.filter((pool) => pool.baseMint.toLowerCase() === lower);
    if (asBase.length > 0) return { kind: "mint", pool: asBase[0], pools: asBase };
    const asQuote = pools.filter((pool) => pool.quoteMint.toLowerCase() === lower);
    if (asQuote.length > 0) {
      const oriented = asQuote.map((pool) => orientedPool(pool, pool.quoteMint));
      return { kind: "mint", pool: oriented[0], pools: oriented };
    }
    return null;
  } catch {
    return null;
  }
}
