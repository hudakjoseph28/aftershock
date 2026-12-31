import { PublicKey } from "@solana/web3.js";
import { isContractAddress, normalizeAddress } from "@/lib/live-token/address";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "@/lib/live-token/constants";
import { fail } from "@/lib/live-token/errors";
import { mintInfo } from "@/lib/live-token/pool";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { loadPoolState } from "@/lib/live-token/pool";
import { ensureMainnet, fetchJson, withRpcRetry } from "@/lib/live-token/rpc";
import type { DrydockResult } from "@/lib/live-token/contract";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import { asNumber } from "@/lib/market-tape/numbers";

export type ConfidenceInputKind =
  | "mint"
  | "pair"
  | "dbc-pool"
  | "dbc-config"
  | "damm-v2-pool"
  | "pumpfun-curve";

export interface ConfidenceMarket {
  inputAddress: string;
  inputKind: ConfidenceInputKind;
  mint: string;
  poolAddress: string;
  dex: string;
  quoteMint: string;
  quoteReserve: number | null;
  priceQuote: string | null;
  decimals: number;
  supplyAtoms: bigint;
  liveMarket: ResolvedLiveMarket;
}

interface DexPair {
  pairAddress?: string;
  dexId?: string;
  priceNative?: string;
  liquidity?: { quote?: number | null; usd?: number | null } | null;
  baseToken?: { address?: string };
  quoteToken?: { address?: string; symbol?: string };
}

const DEXSCREENER_TOKEN = "https://api.dexscreener.com/latest/dex/tokens";
const DEXSCREENER_PAIR = "https://api.dexscreener.com/latest/dex/pairs/solana";
const GECKO_TOKEN_POOLS =
  "https://api.geckoterminal.com/api/v2/networks/solana/tokens";
const PUMPFUN_PROGRAM_ID = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

function quotePreferred(mint: string | undefined): boolean {
  return mint === WRAPPED_SOL_MINT || mint === USDC_MINT;
}

function pairMint(pair: DexPair): string | null {
  const base = pair.baseToken?.address;
  const quote = pair.quoteToken?.address;
  if (!base) return null;
  if (quotePreferred(quote) || !quote) return base;
  if (quotePreferred(base)) return quote;
  return base;
}

function liquidityUsd(pair: DexPair): number {
  return asNumber(pair.liquidity?.usd ?? 0);
}

function pickPrimaryPair(pairs: DexPair[], pinned?: string): DexPair | null {
  if (pinned) {
    const hit = pairs.find(
      (pair) => pair.pairAddress?.toLowerCase() === pinned.toLowerCase(),
    );
    if (hit) return hit;
  }
  const ranked = [...pairs].sort((a, b) => liquidityUsd(b) - liquidityUsd(a));
  const preferred = ranked.find((pair) => quotePreferred(pair.quoteToken?.address));
  return preferred ?? ranked[0] ?? null;
}

async function dexscreenerPairsForToken(mint: string): Promise<DexPair[]> {
  try {
    const response = await fetchJson(`${DEXSCREENER_TOKEN}/${mint}`, {
      timeoutMs: 8_000,
    });
    const pairs = (response.body as { pairs?: DexPair[] } | null)?.pairs;
    return Array.isArray(pairs)
      ? pairs.filter((pair) => pair.pairAddress && pairMint(pair))
      : [];
  } catch {
    return [];
  }
}

async function dexscreenerPair(address: string): Promise<DexPair | null> {
  try {
    const response = await fetchJson(`${DEXSCREENER_PAIR}/${address}`, {
      timeoutMs: 8_000,
    });
    const body = response.body as { pair?: DexPair; pairs?: DexPair[] } | null;
    if (body?.pair?.pairAddress) return body.pair;
    const first = body?.pairs?.[0];
    return first?.pairAddress ? first : null;
  } catch {
    return null;
  }
}

async function geckoPools(mint: string): Promise<DexPair[]> {
  try {
    const response = await fetchJson(`${GECKO_TOKEN_POOLS}/${mint}/pools`, {
      timeoutMs: 8_000,
    });
    const rows =
      (
        response.body as {
          data?: Array<{
            attributes?: {
              address?: string;
              reserve_in_usd?: string;
              base_token_price_quote_token?: string;
            };
            relationships?: {
              dex?: { data?: { id?: string } };
              quote_token?: { data?: { id?: string } };
              base_token?: { data?: { id?: string } };
            };
          }>;
        } | null
      )?.data ?? [];
    return rows
      .map((row) => {
        const quoteId = row.relationships?.quote_token?.data?.id ?? "";
        const baseId = row.relationships?.base_token?.data?.id ?? "";
        const quoteMint = quoteId.replace(/^solana_/, "");
        const baseMint = baseId.replace(/^solana_/, "");
        return {
          pairAddress: row.attributes?.address,
          dexId: row.relationships?.dex?.data?.id,
          priceNative: row.attributes?.base_token_price_quote_token,
          liquidity: {
            usd: asNumber(row.attributes?.reserve_in_usd),
            quote: null,
          },
          baseToken: { address: baseMint || mint },
          quoteToken: { address: quoteMint },
        } satisfies DexPair;
      })
      .filter((pair) => pair.pairAddress);
  } catch {
    return [];
  }
}

async function readAccount(address: string): Promise<{
  owner: string;
  data: Buffer;
} | null> {
  try {
    const info = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getAccountInfo(new PublicKey(address));
    });
    if (!info) return null;
    return { owner: info.owner.toBase58(), data: info.data };
  } catch {
    return null;
  }
}

async function isMintAccount(address: string): Promise<boolean> {
  const account = await readAccount(address);
  if (!account) return false;
  if (
    account.owner !== TOKEN_PROGRAM_ID &&
    account.owner !== TOKEN_2022_PROGRAM_ID
  ) {
    return false;
  }
  try {
    const parsed = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getParsedAccountInfo(new PublicKey(address));
    });
    const data = parsed.value?.data;
    return Boolean(
      data &&
        typeof data === "object" &&
        "parsed" in data &&
        (data as { parsed?: { type?: string } }).parsed?.type === "mint",
    );
  } catch {
    return false;
  }
}

function pumpCurveAddress(mint: string): string | null {
  try {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from("bonding-curve"), new PublicKey(mint).toBuffer()],
      new PublicKey(PUMPFUN_PROGRAM_ID),
    );
    return pda.toBase58();
  } catch {
    return null;
  }
}

async function pumpCurveIfPresent(mint: string): Promise<string | null> {
  const curve = pumpCurveAddress(mint);
  if (!curve) return null;
  const account = await readAccount(curve);
  return account ? curve : null;
}

function stubMarket(
  pastedAddress: string,
  mint: string,
  poolAddress: string,
): ResolvedLiveMarket {
  return {
    pastedAddress,
    inputAddress: pastedAddress,
    inputKind: pastedAddress === mint ? "mint" : "pair",
    mint,
    activePoolAddress: poolAddress,
    activeVenue: "dbc",
    migrated: false,
    quoteMint: WRAPPED_SOL_MINT,
    dex: "unknown",
    quoteMethod: "aggregator",
    sources: ["rpc"],
    pools: [],
  };
}

async function overlayDbc(
  market: ConfidenceMarket,
): Promise<ConfidenceMarket> {
  const resolved = await resolveLiveAddress(market.mint);
  if (!resolved.ok) {
    const byInput = await resolveLiveAddress(market.inputAddress);
    if (!byInput.ok) return market;
    return overlayResolved(market, byInput.value);
  }
  return overlayResolved(market, resolved.value);
}

async function overlayResolved(
  market: ConfidenceMarket,
  resolved: ResolvedLiveMarket,
): Promise<ConfidenceMarket> {
  let quoteReserve = market.quoteReserve;
  let priceQuote = market.priceQuote;
  try {
    const pool = await loadPoolState(resolved);
    quoteReserve = asNumber(pool.pool.quoteReserve);
    priceQuote = pool.pool.price;
  } catch {
    // Keep Dexscreener liquidity when DBC pool math is unavailable.
  }
  const pinnedPair =
    market.inputKind === "pair" ||
    market.inputKind === "dbc-pool" ||
    market.inputKind === "damm-v2-pool";
  return {
    ...market,
    mint: resolved.mint,
    poolAddress: pinnedPair ? market.poolAddress : resolved.activePoolAddress,
    quoteReserve,
    priceQuote,
    liveMarket: {
      ...resolved,
      pastedAddress: market.inputAddress,
      activePoolAddress: pinnedPair
        ? market.poolAddress
        : resolved.activePoolAddress,
    },
  };
}

async function finishMarket(
  inputAddress: string,
  inputKind: ConfidenceInputKind,
  mint: string,
  pair: DexPair | null,
  poolAddress: string,
  dex: string,
): Promise<DrydockResult<ConfidenceMarket>> {
  let decimals = 6;
  let supplyAtoms = BigInt(0);
  try {
    const info = await mintInfo(mint);
    decimals = info.decimals;
    supplyAtoms = info.supply;
  } catch (error) {
    return fail(
      "unknown-address",
      error instanceof Error ? error.message : "Mint account could not be read.",
      "address",
    );
  }
  const quoteMint = pair?.quoteToken?.address || WRAPPED_SOL_MINT;
  const quoteReserve =
    pair?.liquidity?.quote !== undefined && pair.liquidity?.quote !== null
      ? asNumber(pair.liquidity.quote)
      : null;
  const market: ConfidenceMarket = {
    inputAddress,
    inputKind,
    mint,
    poolAddress,
    dex,
    quoteMint,
    quoteReserve: quoteReserve && quoteReserve > 0 ? quoteReserve : null,
    priceQuote: pair?.priceNative ?? null,
    decimals,
    supplyAtoms,
    liveMarket: stubMarket(inputAddress, mint, poolAddress),
  };
  return { ok: true, value: await overlayDbc(market) };
}

export async function resolveConfidenceMarket(
  rawAddress: string,
): Promise<DrydockResult<ConfidenceMarket>> {
  const address = normalizeAddress(rawAddress);
  if (!address) {
    return fail("invalid-request", "address is required", "address");
  }
  if (!isContractAddress(address)) {
    return fail("invalid-request", "address is not a Solana account", "address");
  }

  // Fast path: the shared resolver is cached (10 min) and already knows the
  // mint, pool, and venue. The Dexscreener pair probe below costs extra calls
  // and used to push confidence past its route budget.
  const fast = await resolveLiveAddress(address).catch(() => null);
  if (fast?.ok) {
    let decimals = fast.value.decimals ?? 0;
    let supplyAtoms = BigInt(0);
    let quoteReserve: number | null = null;
    let priceQuote: string | null = null;
    try {
      const pool = await loadPoolState(fast.value);
      decimals = pool.decimals;
      supplyAtoms = pool.supplyAtoms;
      quoteReserve = asNumber(pool.pool.quoteReserve);
      priceQuote = pool.pool.price;
    } catch {
      try {
        const info = await mintInfo(fast.value.mint);
        decimals = info.decimals;
        supplyAtoms = info.supply;
      } catch {
        // Leave supply unknown; scoring treats missing supply as unknown.
      }
    }
    const kind = fast.value.inputKind;
    return {
      ok: true,
      value: {
        inputAddress: address,
        inputKind:
          kind === "pair" || kind === "dbc-pool" || kind === "damm-v2-pool"
            ? kind
            : "mint",
        mint: fast.value.mint,
        poolAddress: fast.value.activePoolAddress,
        dex: fast.value.dex,
        quoteMint: fast.value.quoteMint,
        quoteReserve,
        priceQuote,
        decimals,
        supplyAtoms,
        liveMarket: fast.value,
      },
    };
  }

  const asPair = await dexscreenerPair(address);
  if (asPair?.pairAddress) {
    const mint = pairMint(asPair);
    if (!mint) {
      return fail(
        "unknown-address",
        "Address is not a Solana mint or pool.",
        "address",
      );
    }
    return finishMarket(
      asPair.pairAddress,
      "pair",
      mint,
      asPair,
      asPair.pairAddress,
      asPair.dexId ?? "unknown",
    );
  }

  let mint: string | null = null;
  const tokenPairs = await dexscreenerPairsForToken(address);
  if (tokenPairs.length > 0) {
    mint = pairMint(tokenPairs[0]) ?? address;
    const canonical =
      tokenPairs.find(
        (pair) =>
          pair.baseToken?.address?.toLowerCase() === address.toLowerCase() ||
          pair.quoteToken?.address?.toLowerCase() === address.toLowerCase(),
      ) ?? tokenPairs[0];
    mint =
      canonical.baseToken?.address?.toLowerCase() === address.toLowerCase()
        ? canonical.baseToken.address!
        : canonical.quoteToken?.address?.toLowerCase() === address.toLowerCase()
          ? canonical.quoteToken.address!
          : mint;
  }

  if (!mint && (await isMintAccount(address))) {
    mint = address;
  }

  if (!mint) {
    const dbc = await resolveLiveAddress(address);
    if (dbc.ok) {
      mint = dbc.value.mint;
      const pairs = await dexscreenerPairsForToken(mint);
      const primary = pickPrimaryPair(pairs, dbc.value.activePoolAddress);
      return finishMarket(
        address,
        dbc.value.migrated ? "damm-v2-pool" : "dbc-pool",
        mint,
        primary,
        dbc.value.activePoolAddress,
        dbc.value.activeVenue,
      );
    }
    return fail(
      "unknown-address",
      "Address is not a Solana mint or pool.",
      "address",
    );
  }

  let pairs = tokenPairs.length > 0 ? tokenPairs : await dexscreenerPairsForToken(mint);
  if (pairs.length === 0) {
    pairs = await geckoPools(mint);
  }
  const primary = pickPrimaryPair(pairs);
  if (primary?.pairAddress) {
    return finishMarket(
      mint,
      "mint",
      mint,
      primary,
      primary.pairAddress,
      primary.dexId ?? "unknown",
    );
  }

  const curve = await pumpCurveIfPresent(mint);
  if (curve) {
    return finishMarket(mint, "mint", mint, null, curve, "pumpfun-curve");
  }

  const dbc = await resolveLiveAddress(mint);
  if (dbc.ok) {
    return finishMarket(
      mint,
      "mint",
      dbc.value.mint,
      null,
      dbc.value.activePoolAddress,
      dbc.value.activeVenue,
    );
  }

  return fail(
    "no-pool",
    "No pool or bonding curve found for this mint.",
    "address",
  );
}
