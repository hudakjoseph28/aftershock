import { USDC_MINT, WRAPPED_SOL_MINT } from "./constants";
import { readFreshCache, writeCache } from "./cache";
import { fetchJson } from "./rpc";

const SOL_USD_CACHE_MS = 60_000;
const SOL_USD_KEY = "sol-usd";

function finiteUsd(value: unknown): number | undefined {
  const usd = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(usd) || usd <= 0) return undefined;
  return usd;
}

async function coinGeckoSolUsd(): Promise<number | undefined> {
  const response = await fetchJson(
    "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd",
    { timeoutMs: 4_000 },
  );
  if (response.status !== 200 || !response.body || typeof response.body !== "object") {
    return undefined;
  }
  return finiteUsd((response.body as { solana?: { usd?: number } }).solana?.usd);
}

async function coinbaseSolUsd(): Promise<number | undefined> {
  const response = await fetchJson("https://api.coinbase.com/v2/prices/SOL-USD/spot", {
    timeoutMs: 4_000,
  });
  if (response.status !== 200 || !response.body || typeof response.body !== "object") {
    return undefined;
  }
  return finiteUsd((response.body as { data?: { amount?: string } }).data?.amount);
}

export async function loadSolUsd(): Promise<string | undefined> {
  const fresh = readFreshCache<string>(SOL_USD_KEY, SOL_USD_CACHE_MS);
  if (fresh) return fresh.value;
  try {
    const [gecko, coinbase] = await Promise.all([
      coinGeckoSolUsd().catch(() => undefined),
      coinbaseSolUsd().catch(() => undefined),
    ]);
    const quotes = [gecko, coinbase].filter((value): value is number => value !== undefined);
    if (quotes.length === 0) {
      const stale = readFreshCache<string>(SOL_USD_KEY, Number.POSITIVE_INFINITY);
      return stale?.value;
    }
    if (quotes.length === 2) {
      const spread = Math.abs(quotes[0] - quotes[1]) / Math.min(quotes[0], quotes[1]);
      if (spread > 0.05) {
        const stale = readFreshCache<string>(SOL_USD_KEY, Number.POSITIVE_INFINITY);
        return stale?.value;
      }
    }
    const usd = quotes.reduce((sum, value) => sum + value, 0) / quotes.length;
    const text = usd.toFixed(4).replace(/\.?0+$/, "");
    writeCache(SOL_USD_KEY, text, quotes.length === 2 ? "coingecko+coinbase" : "single-source");
    return text;
  } catch {
    const stale = readFreshCache<string>(SOL_USD_KEY, Number.POSITIVE_INFINITY);
    return stale?.value;
  }
}

export function quoteUsdPrice(
  quoteMint: string,
  solUsd?: string,
): string | undefined {
  if (quoteMint === USDC_MINT) return "1";
  if (quoteMint === WRAPPED_SOL_MINT) return solUsd;
  return undefined;
}

export function marketCapUsd(
  marketCapQuote: string,
  quoteUsd?: string,
): string | undefined {
  if (!quoteUsd) return undefined;
  const value = Number(marketCapQuote) * Number(quoteUsd);
  if (!Number.isFinite(value)) return undefined;
  return value.toFixed(2);
}
