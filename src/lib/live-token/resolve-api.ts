import type { DrydockResult, InputKind, QuoteMethod } from "./contract";
import { fail, ok } from "./errors";
import { loadTokenMetadata } from "./metadata";
import { mintInfo } from "./pool";
import { HOST_RESOLVE_CACHE_MS } from "@/lib/engine/cache";
import { resolveLiveAddress } from "./resolve";

export interface ResolveRequest {
  address: string;
}

export interface ResolveValue {
  inputAddress: string;
  inputKind: InputKind;
  mint: string;
  name?: string;
  symbol?: string;
  decimals: number;
  primaryPool: {
    poolAddress: string;
    dex: string;
    quoteMint: string;
    quoteSymbol?: string;
  };
  pools: Array<{
    poolAddress: string;
    dex: string;
    quoteMint: string;
    liquidityUsd: string;
  }>;
  quoteMethod: QuoteMethod;
  sources: string[];
}

const resolveValueCache = new Map<string, { at: number; value: ResolveValue }>();
const RESOLVE_VALUE_TTL_MS = HOST_RESOLVE_CACHE_MS;
const decimalsByMint = new Map<string, number>();

export async function resolveAddress(
  req: ResolveRequest,
): Promise<DrydockResult<ResolveValue>> {
  if (!req?.address || typeof req.address !== "string") {
    return fail("invalid-request", "address is required", "address");
  }
  const cacheKey = req.address.trim();
  const hit = resolveValueCache.get(cacheKey);
  if (hit && Date.now() - hit.at < RESOLVE_VALUE_TTL_MS) {
    return ok(hit.value);
  }
  const started = Date.now();
  const resolved = await resolveLiveAddress(req.address);
  if (!resolved.ok) {
    if (resolved.error.code === "unknown-address") {
      return fail(
        "unknown-address",
        "Address is not a Solana mint or pool.",
        "address",
      );
    }
    return resolved;
  }
  const market = resolved.value;

  // Decimals: prefer the value resolve already read from the mint account.
  // Only re-read when it is missing, and never report 0 just because a read
  // failed (a rate-limited RPC used to turn 6-decimal mints into decimals 0).
  let decimals: number | undefined = market.decimals;
  if (decimals === undefined) {
    try {
      decimals = (await mintInfo(market.mint)).decimals;
    } catch {
      decimals = undefined;
    }
  }
  if (decimals === undefined) {
    decimals = decimalsByMint.get(market.mint);
  }
  if (decimals === undefined) {
    return fail(
      "invalid-request",
      "Token decimals could not be read right now. Try again in a moment.",
      "address",
    );
  }

  // Names: Dexscreener already returned them during discovery. Only fall back
  // to the on-chain metadata read (which also fetches the image URI) when not.
  let name = market.name;
  let symbol = market.symbol;
  if (!name && !symbol) {
    const metadata = await loadTokenMetadata(null, market.mint, market.dbcPoolAddress);
    name = metadata.metadata.name;
    symbol = metadata.metadata.symbol;
  }
  const value: ResolveValue = {
    inputAddress: req.address.trim(),
    inputKind: market.inputKind,
    mint: market.mint,
    name,
    symbol,
    decimals,
    primaryPool: {
      poolAddress: market.activePoolAddress,
      dex: market.dex,
      quoteMint: market.quoteMint,
      quoteSymbol: market.quoteSymbol,
    },
    pools:
      market.pools.length > 0
        ? market.pools
        : [
            {
              poolAddress: market.activePoolAddress,
              dex: market.dex,
              quoteMint: market.quoteMint,
              liquidityUsd: "0",
            },
          ],
    quoteMethod: market.quoteMethod,
    sources: market.sources,
  };
  const entry = { at: Date.now(), value };
  resolveValueCache.set(cacheKey, entry);
  decimalsByMint.set(market.mint, decimals);
  console.info(`[timing] resolve ${cacheKey} ${Date.now() - started}ms`);
  return ok(value);
}
