import { PublicKey } from "@solana/web3.js";
import { isContractAddress } from "@/lib/live-token/address";
import {
  DAMM_V2_PROGRAM_ID,
  DBC_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "@/lib/live-token/constants";
import { loadHolders } from "@/lib/live-token/holders";
import { loadMarketContext } from "@/lib/market-tape/market";
import { ensureMainnet, fetchJson, withRpcRetry } from "@/lib/live-token/rpc";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import type {
  AnalyticsInputKind,
  AnalyticsMarket,
  WalletAnalyticsResult,
} from "./types";

const PUMPFUN_PROGRAM_ID = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const DEXSCREENER_TOKEN = "https://api.dexscreener.com/latest/dex/tokens";
const DEXSCREENER_PAIR = "https://api.dexscreener.com/latest/dex/pairs/solana";
const GECKO_POOL = "https://api.geckoterminal.com/api/v2/networks/solana/pools";
const GECKO_TOKEN_POOLS =
  "https://api.geckoterminal.com/api/v2/networks/solana/tokens";

interface DexPair {
  pairAddress?: string;
  dexId?: string;
  baseToken?: { address?: string; symbol?: string; name?: string };
  quoteToken?: { address?: string; symbol?: string };
  liquidity?: { usd?: number };
}

function fail<T>(
  code: "invalid-request" | "unknown-address" | "unknown-mint" | "no-pool",
  message: string,
  field = "address",
): WalletAnalyticsResult<T> {
  return { ok: false, error: { code, message, field } };
}

function quoteMintOf(pair: DexPair): boolean {
  const quote = pair.quoteToken?.address;
  return quote === WRAPPED_SOL_MINT || quote === USDC_MINT;
}

function tokenMintOf(pair: DexPair): string | null {
  const base = pair.baseToken?.address;
  const quote = pair.quoteToken?.address;
  if (base && base !== WRAPPED_SOL_MINT && base !== USDC_MINT) return base;
  if (quote && quote !== WRAPPED_SOL_MINT && quote !== USDC_MINT) return quote;
  return base ?? quote ?? null;
}

function pickPrimaryPair(pairs: DexPair[], pinned?: string): DexPair | null {
  if (pinned) {
    const hit = pairs.find((row) => row.pairAddress === pinned);
    if (hit) return hit;
  }
  const ranked = [...pairs].sort(
    (a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0),
  );
  return ranked.find(quoteMintOf) ?? ranked[0] ?? null;
}

async function readJson(url: string): Promise<unknown | null> {
  try {
    const response = await fetchJson(url, { timeoutMs: 8_000 });
    if (response.status !== 200) return null;
    return response.body;
  } catch {
    return null;
  }
}

async function dexscreenerTokenPairs(mint: string): Promise<DexPair[]> {
  const body = await readJson(`${DEXSCREENER_TOKEN}/${mint}`);
  const pairs = (body as { pairs?: DexPair[] } | null)?.pairs;
  return Array.isArray(pairs) ? pairs.filter((row) => row.pairAddress) : [];
}

async function dexscreenerPair(address: string): Promise<DexPair | null> {
  const body = await readJson(`${DEXSCREENER_PAIR}/${address}`);
  const pair = (body as { pair?: DexPair; pairs?: DexPair[] } | null)?.pair;
  if (pair?.pairAddress) return pair;
  const pairs = (body as { pairs?: DexPair[] } | null)?.pairs;
  return Array.isArray(pairs) ? (pairs[0] ?? null) : null;
}

async function geckoPoolMint(address: string): Promise<{
  mint: string;
  poolAddress: string;
} | null> {
  const body = await readJson(`${GECKO_POOL}/${address}`);
  const data = (body as { data?: { attributes?: { address?: string } ; relationships?: { base_token?: { data?: { id?: string } }; quote_token?: { data?: { id?: string } } } } } | null)?.data;
  const baseId = data?.relationships?.base_token?.data?.id ?? "";
  const quoteId = data?.relationships?.quote_token?.data?.id ?? "";
  const base = baseId.replace(/^solana_/, "");
  const quote = quoteId.replace(/^solana_/, "");
  const mint =
    base && base !== WRAPPED_SOL_MINT && base !== USDC_MINT
      ? base
      : quote && quote !== WRAPPED_SOL_MINT && quote !== USDC_MINT
        ? quote
        : base || quote;
  if (!mint) return null;
  return { mint, poolAddress: data?.attributes?.address ?? address };
}

async function geckoTokenPools(mint: string): Promise<string[]> {
  const body = await readJson(`${GECKO_TOKEN_POOLS}/${mint}/pools`);
  const rows = (body as { data?: Array<{ attributes?: { address?: string; reserve_in_usd?: string } }> } | null)?.data ?? [];
  return rows
    .map((row) => ({
      address: row.attributes?.address ?? "",
      reserve: Number(row.attributes?.reserve_in_usd ?? 0),
    }))
    .filter((row) => row.address)
    .sort((a, b) => b.reserve - a.reserve)
    .map((row) => row.address);
}

async function mintMeta(mint: string): Promise<{
  decimals: number;
  supplyAtoms: bigint;
  symbol?: string;
} | null> {
  try {
    const parsed = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getParsedAccountInfo(new PublicKey(mint));
    });
    const data = parsed.value?.data;
    if (!data || typeof data !== "object" || !("parsed" in data)) return null;
    const info = (
      data as {
        parsed?: { type?: string; info?: { decimals?: number; supply?: string } };
      }
    ).parsed;
    if (info?.type !== "mint") return null;
    const decimals = info.info?.decimals ?? 0;
    const supplyAtoms = BigInt(info.info?.supply ?? "0");
    return { decimals, supplyAtoms };
  } catch {
    return null;
  }
}

async function accountOwner(address: string): Promise<{
  owner: string;
  exists: boolean;
} | null> {
  try {
    const info = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getAccountInfo(new PublicKey(address));
    });
    if (!info) return { owner: "", exists: false };
    return { owner: info.owner.toBase58(), exists: true };
  } catch {
    return null;
  }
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

function inputKindFromExisting(
  address: string,
  market: ResolvedLiveMarket,
): AnalyticsInputKind {
  if (address === market.mint) return "mint";
  if (address === market.dammV2PoolAddress) return "damm-v2-pool";
  if (address === market.dbcPoolAddress) return "dbc-pool";
  if (address === market.dbcConfigAddress) return "dbc-config";
  return "pair";
}

async function finishMarket(
  inputAddress: string,
  inputKind: AnalyticsInputKind,
  mint: string,
  poolAddress: string,
  symbolHint?: string,
): Promise<WalletAnalyticsResult<AnalyticsMarket>> {
  const meta = await mintMeta(mint);
  if (!meta) {
    return fail("unknown-address", "Address is not a Solana mint or pool.");
  }
  const tapeMarket = stubMarket(inputAddress, mint, poolAddress);
  const holders = await loadHolders(tapeMarket, meta.decimals, meta.supplyAtoms);
  return {
    ok: true,
    value: {
      inputAddress,
      inputKind,
      mint,
      poolAddress,
      symbol: symbolHint?.trim() || "tokens",
      decimals: meta.decimals,
      supplyAtoms: meta.supplyAtoms,
      holders: holders.holders.filter((row) => row.isPoolInventory === false),
      holdersFreshness: holders.freshness,
      tapeMarket,
    },
  };
}

async function resolveGeneric(
  address: string,
): Promise<WalletAnalyticsResult<AnalyticsMarket>> {
  const account = await accountOwner(address);
  if (!account) {
    return fail("unknown-address", "Mainnet RPC read failed.");
  }

  if (account.exists && (account.owner === TOKEN_PROGRAM_ID || account.owner === TOKEN_2022_PROGRAM_ID)) {
    const meta = await mintMeta(address);
    if (meta) {
      const pairs = await dexscreenerTokenPairs(address);
      const primary = pickPrimaryPair(pairs);
      const gecko = primary ? [] : await geckoTokenPools(address);
      const poolAddress = primary?.pairAddress ?? gecko[0];
      if (!poolAddress) {
        return fail("no-pool", "No pool or bonding curve found for this mint.");
      }
      return finishMarket(
        address,
        "mint",
        address,
        poolAddress,
        primary?.baseToken?.symbol ?? primary?.quoteToken?.symbol,
      );
    }
  }

  const pair = await dexscreenerPair(address);
  if (pair?.pairAddress) {
    const mint = tokenMintOf(pair);
    if (!mint) {
      return fail("unknown-address", "Address is not a Solana mint or pool.");
    }
    return finishMarket(
      address,
      "pair",
      mint,
      pair.pairAddress,
      pair.baseToken?.symbol,
    );
  }

  const gecko = await geckoPoolMint(address);
  if (gecko) {
    return finishMarket(address, "pair", gecko.mint, gecko.poolAddress);
  }

  if (account.exists && account.owner === PUMPFUN_PROGRAM_ID) {
    return fail("no-pool", "No pool or bonding curve found for this mint.");
  }
  if (
    account.exists &&
    (account.owner === DBC_PROGRAM_ID || account.owner === DAMM_V2_PROGRAM_ID)
  ) {
    return fail("unknown-address", "Address is not a Solana mint or pool.");
  }
  if (!account.exists) {
    return fail("unknown-address", "Address is not a Solana mint or pool.");
  }
  return fail("unknown-address", "Address is not a Solana mint or pool.");
}

export async function loadAnalyticsMarket(
  address: string,
): Promise<WalletAnalyticsResult<AnalyticsMarket>> {
  if (!address.trim()) {
    return fail("invalid-request", "address is required");
  }
  if (!isContractAddress(address.trim())) {
    return fail("invalid-request", "address is not a Solana account");
  }

  const existing = await loadMarketContext(address.trim());
  if (existing.ok) {
    const market = existing.value.market;
    const pairs = await dexscreenerTokenPairs(market.mint);
    const primary = pickPrimaryPair(pairs, market.activePoolAddress);
    return {
      ok: true,
      value: {
        inputAddress: address.trim(),
        inputKind: inputKindFromExisting(address.trim(), market),
        mint: market.mint,
        poolAddress: market.activePoolAddress,
        symbol: primary?.baseToken?.symbol?.trim() || "tokens",
        decimals: existing.value.pool.decimals,
        supplyAtoms: existing.value.pool.supplyAtoms,
        holders: existing.value.holders.holders.filter(
          (row) => row.isPoolInventory === false,
        ),
        holdersFreshness: existing.value.holders.freshness,
        tapeMarket: market,
      },
    };
  }

  if (existing.error.code === "invalid-request") {
    return fail("invalid-request", existing.error.message, existing.error.field);
  }

  return resolveGeneric(address.trim());
}
