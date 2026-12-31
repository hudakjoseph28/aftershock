import { PublicKey } from "@solana/web3.js";
import { isContractAddress } from "@/lib/live-token/address";
import { atomsToUi } from "@/lib/live-token/amounts";
import { WRAPPED_SOL_MINT } from "@/lib/live-token/constants";
import { loadHolders } from "@/lib/live-token/holders";
import { readCache } from "@/lib/live-token/cache";
import { withDeadline } from "@/lib/engine/deadline";
import type { HolderLoad } from "@/lib/live-token/types";
import { ensureMainnet, withRpcRetry } from "@/lib/live-token/rpc";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import { loadSolUsd, quoteUsdPrice } from "@/lib/live-token/usd";
import { fail } from "./errors";
import {
  formatAtoms,
  marketCapQuote,
  marketCapUsd,
  parseUiToAtoms,
  percentMoveBps,
  projectCandles,
  shareOfBag,
  supplyShareBps,
} from "./math";
import { quoteWhatIfSell } from "./quote";
import { resolveWhatIfAddress } from "./resolve";
import {
  WHAT_IF_CONTRACT_VERSION,
  WHAT_IF_DISCLAIMER,
  type WhatIfPreset,
  type WhatIfRequest,
  type WhatIfResult,
  type WhatIfSeller,
} from "./types";

const PRESETS = new Set<WhatIfPreset>([
  "top-5-holders",
  "top-10-holders",
  "supply-share",
]);

function asInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function parseRequest(body: WhatIfRequest):
  | {
      ok: true;
      address: string;
      wallets: string[] | null;
      preset: WhatIfPreset | null;
      shareSoldBps: number;
      candleCount: number;
      poolAddress?: string;
    }
  | WhatIfResult {
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (!address) {
    return fail("invalid-request", "address is required", "address");
  }
  const shareSoldBps = asInt(body.shareSoldBps);
  if (shareSoldBps === null || shareSoldBps < 1 || shareSoldBps > 10_000) {
    return fail(
      "invalid-request",
      "shareSoldBps must be an integer from 1 to 10000",
      "shareSoldBps",
    );
  }
  const hasWallets = Array.isArray(body.wallets);
  const presetRaw = typeof body.preset === "string" ? body.preset.trim() : "";
  const hasPreset = presetRaw.length > 0;
  if (hasWallets === hasPreset) {
    return fail(
      "invalid-request",
      "Send wallets or a preset, not both.",
      hasWallets ? "preset" : "wallets",
    );
  }
  let wallets: string[] | null = null;
  let preset: WhatIfPreset | null = null;
  if (hasWallets) {
    const list = (body.wallets ?? [])
      .map((wallet) => String(wallet).trim())
      .filter(Boolean);
    if (list.length < 1 || list.length > 25) {
      return fail(
        "invalid-request",
        "wallets must contain 1 to 25 addresses",
        "wallets",
      );
    }
    for (const wallet of list) {
      if (!isContractAddress(wallet)) {
        return fail("invalid-request", "wallet is not a Solana address", "wallets");
      }
      try {
        new PublicKey(wallet);
      } catch {
        return fail("invalid-request", "wallet is not a Solana address", "wallets");
      }
    }
    wallets = [...new Set(list)];
  } else {
    if (!PRESETS.has(presetRaw as WhatIfPreset)) {
      return fail(
        "invalid-request",
        "preset must be top-5-holders, top-10-holders, or supply-share",
        "preset",
      );
    }
    preset = presetRaw as WhatIfPreset;
  }
  let candleCount = 8;
  if (body.candleCount !== undefined) {
    const parsed = asInt(body.candleCount);
    if (parsed === null || parsed < 1 || parsed > 24) {
      return fail(
        "invalid-request",
        "candleCount must be an integer from 1 to 24",
        "candleCount",
      );
    }
    candleCount = parsed;
  }
  const poolAddress =
    typeof body.poolAddress === "string" && body.poolAddress.trim()
      ? body.poolAddress.trim()
      : undefined;
  return {
    ok: true,
    address,
    wallets,
    preset,
    shareSoldBps,
    candleCount,
    poolAddress,
  };
}

async function readWalletBagAtoms(
  wallet: string,
  mint: string,
): Promise<bigint> {
  const connection = await ensureMainnet();
  const accounts = await withRpcRetry(() =>
    connection.getTokenAccountsByOwner(new PublicKey(wallet), {
      mint: new PublicKey(mint),
    }),
  );
  let atoms = BigInt(0);
  for (const row of accounts.value) {
    const data = row.account.data;
    if (data.length < 72) continue;
    atoms += data.readBigUInt64LE(64);
  }
  return atoms;
}

function holderMarket(resolved: {
  mint: string;
  inputAddress: string;
  primaryPool: { poolAddress: string; dex: string; quoteMint: string };
  meteoraVenue?: "dbc" | "damm-v2";
  liveMarket?: ResolvedLiveMarket;
}): ResolvedLiveMarket {
  if (resolved.liveMarket) {
    return {
      ...resolved.liveMarket,
      pastedAddress: resolved.inputAddress,
      activePoolAddress: resolved.primaryPool.poolAddress,
    };
  }
  return {
    pastedAddress: resolved.inputAddress,
    inputAddress: resolved.inputAddress,
    inputKind: "mint",
    mint: resolved.mint,
    activePoolAddress: resolved.primaryPool.poolAddress,
    activeVenue: resolved.meteoraVenue ?? "generic",
    migrated: resolved.meteoraVenue === "damm-v2",
    dbcPoolAddress:
      resolved.meteoraVenue === "dbc" ? resolved.primaryPool.poolAddress : undefined,
    dammV2PoolAddress:
      resolved.meteoraVenue === "damm-v2"
        ? resolved.primaryPool.poolAddress
        : undefined,
    quoteMint: resolved.primaryPool.quoteMint,
    dex: resolved.primaryPool.dex,
    quoteMethod: resolved.meteoraVenue ?? "aggregator",
    sources: ["rpc"],
    pools: [],
  };
}

async function selectSellers(params: {
  mint: string;
  decimals: number;
  supplyAtoms: bigint;
  shareSoldBps: number;
  wallets: string[] | null;
  preset: WhatIfPreset | null;
  market: ResolvedLiveMarket;
}): Promise<
  | { ok: true; sellers: WhatIfSeller[]; soldAtoms: bigint }
  | { ok: false; error: { code: import("./types").WhatIfErrorCode; message: string; field?: string } }
> {
  const { shareSoldBps, decimals, supplyAtoms } = params;
  if (params.preset === "supply-share") {
    const soldAtoms = (supplyAtoms * BigInt(shareSoldBps)) / BigInt(10_000);
    if (soldAtoms <= BigInt(0)) {
      return fail(
        "invalid-request",
        "shareSoldBps is too small for this mint supply",
        "shareSoldBps",
      );
    }
    return {
      ok: true,
      soldAtoms,
      sellers: [
        {
          wallet: "supply",
          bag: formatAtoms(supplyAtoms, decimals),
          soldAmount: formatAtoms(soldAtoms, decimals),
          soldShareOfSupplyBps: supplyShareBps(soldAtoms, supplyAtoms),
        },
      ],
    };
  }

  if (params.wallets) {
    const sellers: WhatIfSeller[] = [];
    let soldAtoms = BigInt(0);
    for (const wallet of params.wallets) {
      let bag = BigInt(0);
      try {
        bag = await readWalletBagAtoms(wallet, params.mint);
      } catch {
        bag = BigInt(0);
      }
      const sold = shareOfBag(bag, shareSoldBps);
      soldAtoms += sold;
      sellers.push({
        wallet,
        bag: formatAtoms(bag, decimals),
        soldAmount: formatAtoms(sold, decimals),
        soldShareOfSupplyBps: supplyShareBps(sold, supplyAtoms),
      });
    }
    if (soldAtoms <= BigInt(0)) {
      return fail(
        "invalid-request",
        "Selected wallets have no sellable balance.",
        "wallets",
      );
    }
    return { ok: true, sellers, soldAtoms };
  }

  let holders = await withDeadline(
    loadHolders(params.market, decimals, supplyAtoms),
    6_000,
    null,
  );
  if (!holders || holders.freshness.status === "unknown" || holders.holders.length === 0) {
    const cached = readCache<HolderLoad>(`holders:v2:${params.mint}`, 24 * 60 * 60_000);
    if (cached) {
      holders = {
        ...cached.value,
        freshness: {
          status: "ok",
          fetchedAtUnix: cached.fetchedAtUnix,
          source: cached.source,
        },
      };
    }
  }
  if (!holders) {
    return fail(
      "holders-unavailable",
      "Holder lookup ran out of time. Try again in a moment.",
      "preset",
    );
  }
  if (holders.freshness.status === "unknown" || holders.holders.length === 0) {
    return fail(
      "holders-unavailable",
      "Top-holder preset needs a holder snapshot.",
      "preset",
    );
  }
  const limit = params.preset === "top-10-holders" ? 10 : 5;
  const top = holders.holders
    .filter((row) => !row.isPoolInventory)
    .slice(0, limit);
  if (top.length === 0) {
    return fail(
      "holders-unavailable",
      "Top-holder preset needs a holder snapshot.",
      "preset",
    );
  }
  const sellers: WhatIfSeller[] = [];
  let soldAtoms = BigInt(0);
  for (const row of top) {
    const bag = parseUiToAtoms(row.amount, decimals);
    const sold = shareOfBag(bag, shareSoldBps);
    soldAtoms += sold;
    sellers.push({
      wallet: row.owner,
      bag: row.amount,
      soldAmount: formatAtoms(sold, decimals),
      soldShareOfSupplyBps: supplyShareBps(sold, supplyAtoms),
    });
  }
  if (soldAtoms <= BigInt(0)) {
    return fail(
      "holders-unavailable",
      "Top-holder preset needs a holder snapshot.",
      "preset",
    );
  }
  return { ok: true, sellers, soldAtoms };
}

export async function runWhatIf(body: WhatIfRequest): Promise<WhatIfResult> {
  const parsed = parseRequest(body ?? {});
  if (!("address" in parsed) || parsed.ok !== true) {
    return parsed as WhatIfResult;
  }

  const resolved = await resolveWhatIfAddress(parsed.address, parsed.poolAddress);
  if (!resolved.ok) {
    const code =
      resolved.error.code === "unknown-mint"
        ? "unknown-address"
        : resolved.error.code;
    if (
      code === "invalid-request" ||
      code === "unknown-address" ||
      code === "no-pool"
    ) {
      return fail(code, resolved.error.message, resolved.error.field ?? "address");
    }
    return fail(
      "unknown-address",
      resolved.error.message || "Address is not a Solana mint or pool.",
      "address",
    );
  }

  const market = resolved.value;
  const sellers = await selectSellers({
    mint: market.mint,
    decimals: market.decimals,
    supplyAtoms: market.supplyAtoms,
    shareSoldBps: parsed.shareSoldBps,
    wallets: parsed.wallets,
    preset: parsed.preset,
    market: holderMarket(market),
  });
  if (!sellers.ok) return sellers;

  const quote = await quoteWhatIfSell(market, sellers.soldAtoms);
  if (!quote) {
    return fail(
      "quote-failure",
      "Aggregator quote failed and constant-product fallback could not be computed.",
      "address",
    );
  }

  const supplyUi = atomsToUi(market.supplyAtoms, market.decimals);
  const beforeCap = marketCapQuote(quote.priceBefore, supplyUi);
  const afterCap = marketCapQuote(quote.priceAfter, supplyUi);
  const solUsd = await loadSolUsd();
  const quoteUsd = quoteUsdPrice(quote.quoteMint, solUsd);
  const quoteOut = formatAtoms(quote.amountOutAtoms, quote.quoteDecimals);
  const now = Math.floor(Date.now() / 1000);

  return {
    ok: true,
    value: {
      engine: {
        contractVersion: WHAT_IF_CONTRACT_VERSION,
        quoteKind: quote.quoteMethod,
        disclaimer: WHAT_IF_DISCLAIMER,
        fakeMoney: true,
        wallet: false,
        transactions: false,
        ...(solUsd ? { solUsd } : {}),
      },
      mint: market.mint,
      inputKind: market.inputKind,
      poolAddress: market.primaryPool.poolAddress,
      quoteMethod: quote.quoteMethod,
      preset: parsed.preset,
      shareSoldBps: parsed.shareSoldBps,
      sellers: sellers.sellers,
      before: {
        priceQuote: quote.priceBefore,
        marketCapQuote: beforeCap,
        marketCapUsd: marketCapUsd(beforeCap, quoteUsd),
      },
      after: {
        priceQuote: quote.priceAfter,
        marketCapQuote: afterCap,
        marketCapUsd: marketCapUsd(afterCap, quoteUsd),
      },
      percentMoveBps: percentMoveBps(beforeCap, afterCap),
      solOut: quote.quoteMint === WRAPPED_SOL_MINT ? quoteOut : null,
      quoteOut,
      quoteAsset: quote.quoteAsset,
      candles: projectCandles({
        priceBefore: quote.priceBefore,
        priceAfter: quote.priceAfter,
        quoteOut,
        candleCount: parsed.candleCount,
        startUnix: now,
      }),
    },
  };
}

export function whatIfHttpStatus(result: WhatIfResult): number {
  if (result.ok) return 200;
  if (result.error.code === "quote-failure") return 502;
  return 400;
}
