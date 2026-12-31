import type { DrydockResult, InputKind, QuoteMethod } from "./contract";
import { fail, ok } from "./errors";
import { loadTokenMetadata } from "./metadata";
import { mintInfo } from "./pool";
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

export async function resolveAddress(
  req: ResolveRequest,
): Promise<DrydockResult<ResolveValue>> {
  if (!req?.address || typeof req.address !== "string") {
    return fail("invalid-request", "address is required", "address");
  }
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
  let decimals = market.decimals ?? 0;
  try {
    decimals = (await mintInfo(market.mint)).decimals;
  } catch {
    // Keep the resolved default when mint metadata cannot be read.
  }
  const metadata = await loadTokenMetadata(null, market.mint, market.dbcPoolAddress);
  return ok({
    inputAddress: req.address.trim(),
    inputKind: market.inputKind,
    mint: market.mint,
    name: metadata.metadata.name,
    symbol: metadata.metadata.symbol,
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
  });
}
