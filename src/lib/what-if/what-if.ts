import { PublicKey } from "@solana/web3.js";
import { isContractAddress } from "@/lib/live-token/address";
import { atomsToUi } from "@/lib/live-token/amounts";
import { WRAPPED_SOL_MINT } from "@/lib/live-token/constants";
import { loadHolders } from "@/lib/live-token/holders";
import {
  classifyHolderExclusion,
  classifyKnownAddress,
  excludedRowFromHolder,
  excludedRowsFromInventory,
  sellableHolders,
  type ExcludedHolderRow,
} from "@/lib/live-token/exclusions";
import { readCache } from "@/lib/live-token/cache";
import { withDeadline } from "@/lib/engine/deadline";
import type { HolderLoad, ResolvedLiveMarket } from "@/lib/live-token/types";
import { ensureMainnet, withRpcRetry } from "@/lib/live-token/rpc";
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
import { bagsFromSellers, runWhatIfScenario } from "./scenarios";
import {
  WHAT_IF_CONTRACT_VERSION,
  WHAT_IF_DISCLAIMER,
  type WhatIfMode,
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

const MODES = new Set<WhatIfMode>(["instant", "twap", "partial"]);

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
      mode: WhatIfMode | null;
      durationMinutes: number;
      chunkCount: number;
      absorbOrganicBuys: boolean;
      organicBuyLookbackSeconds: number;
      partialShareBps: number;
    }
  | WhatIfResult {
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (!address) {
    return fail("invalid-request", "address is required", "address");
  }
  let mode: WhatIfMode | null = null;
  if (body.mode !== undefined && body.mode !== null && body.mode !== "") {
    if (typeof body.mode !== "string" || !MODES.has(body.mode as WhatIfMode)) {
      return fail(
        "invalid-request",
        "mode must be instant, twap, or partial.",
        "mode",
      );
    }
    mode = body.mode as WhatIfMode;
  }
  let partialShareBps = 2500;
  if (body.partialShareBps !== undefined) {
    const parsedPartial =
      typeof body.partialShareBps === "string"
        ? null
        : asInt(body.partialShareBps);
    if (parsedPartial === null || parsedPartial < 1 || parsedPartial > 10_000) {
      return fail(
        "invalid-request",
        "partialShareBps must be an integer from 1 to 10000",
        "partialShareBps",
      );
    }
    partialShareBps = parsedPartial;
  }
  const shareSoldBpsRaw =
    typeof body.shareSoldBps === "string" ? null : asInt(body.shareSoldBps);
  let shareSoldBps = shareSoldBpsRaw;
  if (mode === "partial") {
    if (body.partialShareBps !== undefined) {
      shareSoldBps = partialShareBps;
    } else if (shareSoldBpsRaw !== null) {
      shareSoldBps = shareSoldBpsRaw;
      partialShareBps = shareSoldBpsRaw;
    } else {
      return fail(
        "invalid-request",
        "partialShareBps or shareSoldBps is required",
        "partialShareBps",
      );
    }
  }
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
  let durationMinutes = 10;
  if (body.durationMinutes !== undefined) {
    const parsed = asInt(body.durationMinutes);
    if (parsed === null || parsed < 1 || parsed > 60) {
      return fail(
        "invalid-request",
        "durationMinutes must be an integer from 1 to 60",
        "durationMinutes",
      );
    }
    durationMinutes = parsed;
  }
  let chunkCount = 5;
  if (body.chunkCount !== undefined) {
    const parsed = asInt(body.chunkCount);
    if (parsed === null || parsed < 2 || parsed > 24) {
      return fail(
        "invalid-request",
        "chunkCount must be an integer from 2 to 24",
        "chunkCount",
      );
    }
    chunkCount = parsed;
  }
  let absorbOrganicBuys = false;
  if (body.absorbOrganicBuys !== undefined) {
    if (typeof body.absorbOrganicBuys !== "boolean") {
      return fail(
        "invalid-request",
        "absorbOrganicBuys must be a boolean",
        "absorbOrganicBuys",
      );
    }
    absorbOrganicBuys = body.absorbOrganicBuys;
  }
  let organicBuyLookbackSeconds = 300;
  if (body.organicBuyLookbackSeconds !== undefined) {
    const parsed = asInt(body.organicBuyLookbackSeconds);
    if (parsed === null || parsed < 60 || parsed > 3600) {
      return fail(
        "invalid-request",
        "organicBuyLookbackSeconds must be an integer from 60 to 3600",
        "organicBuyLookbackSeconds",
      );
    }
    organicBuyLookbackSeconds = parsed;
  }
  return {
    ok: true,
    address,
    wallets,
    preset,
    shareSoldBps,
    candleCount,
    poolAddress,
    mode,
    durationMinutes,
    chunkCount,
    absorbOrganicBuys,
    organicBuyLookbackSeconds,
    partialShareBps,
  };
}

function uiToAtoms(amount: string, decimals: number): bigint | null {
  const text = String(amount ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  const digits = whole + (frac + "0".repeat(decimals)).slice(0, decimals);
  try {
    return BigInt(digits);
  } catch {
    return null;
  }
}

async function readWalletBagAtoms(
  wallet: string,
  mint: string,
): Promise<bigint> {
  const accounts = await withRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getTokenAccountsByOwner(new PublicKey(wallet), {
      mint: new PublicKey(mint),
    });
  });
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
  | {
      ok: true;
      sellers: WhatIfSeller[];
      soldAtoms: bigint;
      excluded: ExcludedHolderRow[];
    }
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
      excluded: [],
      sellers: [
        {
          wallet: "supply",
          bag: formatAtoms(supplyAtoms, decimals),
          soldAmount: formatAtoms(soldAtoms, decimals),
          soldShareOfSupplyBps: supplyShareBps(soldAtoms, supplyAtoms),
          label: null,
          exclusionKind: null,
          excludedFromSellImpact: false,
        },
      ],
    };
  }

  if (params.wallets) {
    const holders = await loadHolders(params.market, decimals, supplyAtoms);
    const excluded = excludedRowsFromInventory(holders.inventory);
    const excludedOwners = new Set(excluded.map((row) => row.owner));
    const sellers: WhatIfSeller[] = [];
    const omitted: ExcludedHolderRow[] = [];
    let soldAtoms = BigInt(0);
    const ownerPrograms = await readOwnerPrograms(params.wallets);
    for (const wallet of params.wallets) {
      const known = classifyKnownAddress(wallet);
      const fromHolders = excluded.find((row) => row.owner === wallet);
      const program = ownerPrograms.get(wallet) ?? null;
      const classified =
        known ??
        classifyHolderExclusion({
          owner: wallet,
          ownerProgram: program,
          market: params.market,
        });
      if (fromHolders || classified || excludedOwners.has(wallet)) {
        let bag = BigInt(0);
        try {
          bag = await readWalletBagAtoms(wallet, params.mint);
        } catch {
          bag = BigInt(0);
        }
        const row =
          fromHolders ??
          excludedRowFromHolder({
            owner: wallet,
            amount: formatAtoms(bag, decimals),
            supplyShareBps: supplyShareBps(bag, supplyAtoms),
            isPoolInventory: true,
            exclusionKind: classified?.exclusionKind ?? "program-owned",
            excludedFromSellImpact: true,
            label: classified?.label ?? "Program-owned",
            exclusionReason: classified?.reason ?? "program",
          });
        if (row) omitted.push(row);
        continue;
      }
      let bag = BigInt(0);
      try {
        bag = await readWalletBagAtoms(wallet, params.mint);
      } catch {
        // A failed balance read is not an empty bag. Fall back to the holder
        // snapshot; if the wallet is not listed there either, report the read
        // failure instead of claiming the wallet has nothing to sell.
        const listed = [...holders.holders, ...holders.inventory].find(
          (row) => row.owner === wallet || row.wallet === wallet,
        );
        const fallback = listed ? uiToAtoms(listed.amount, decimals) : null;
        if (fallback === null) {
          return fail(
            "holders-unavailable",
            "Could not read this wallet's token balance. Try again.",
            "wallets",
          );
        }
        bag = fallback;
      }
      const sold = shareOfBag(bag, shareSoldBps);
      soldAtoms += sold;
      sellers.push({
        wallet,
        bag: formatAtoms(bag, decimals),
        soldAmount: formatAtoms(sold, decimals),
        soldShareOfSupplyBps: supplyShareBps(sold, supplyAtoms),
        label: null,
        exclusionKind: null,
        excludedFromSellImpact: false,
      });
    }
    if (soldAtoms <= BigInt(0)) {
      return fail(
        "invalid-request",
        "Selected wallets have no sellable balance.",
        "wallets",
      );
    }
    return {
      ok: true,
      sellers,
      soldAtoms,
      excluded: mergeExcluded(excluded, omitted),
    };
  }

  let holders = await withDeadline(
    loadHolders(params.market, decimals, supplyAtoms),
    4_000,
    null,
  );
  if (!holders || holders.freshness.status === "unknown" || holders.holders.length === 0) {
    const cached =
      readCache<{
        holders: HolderLoad["holders"];
        inventory: HolderLoad["inventory"];
        excluded?: HolderLoad["excluded"];
        totalHolders?: number;
        imageUrl?: string;
      }>(`holders:v3:${params.mint}`, 24 * 60 * 60_000) ??
      readCache<{
        holders: HolderLoad["holders"];
        inventory: HolderLoad["inventory"];
        excluded?: HolderLoad["excluded"];
        totalHolders?: number;
        imageUrl?: string;
      }>(`holders:v2:${params.mint}`, 24 * 60 * 60_000);
    if (cached) {
      holders = {
        holders: cached.value.holders,
        inventory: cached.value.inventory,
        excluded: cached.value.excluded,
        totalHolders: cached.value.totalHolders,
        imageUrl: cached.value.imageUrl,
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
  const top = sellableHolders(holders.holders).slice(0, limit);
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
      label: row.label ?? null,
      exclusionKind: row.exclusionKind ?? null,
      excludedFromSellImpact: false,
    });
  }
  if (soldAtoms <= BigInt(0)) {
    return fail(
      "holders-unavailable",
      "Top-holder preset needs a holder snapshot.",
      "preset",
    );
  }
  return {
    ok: true,
    sellers,
    soldAtoms,
    excluded: excludedRowsFromInventory(holders.inventory),
  };
}

function mergeExcluded(
  base: ExcludedHolderRow[],
  extra: ExcludedHolderRow[],
): ExcludedHolderRow[] {
  const seen = new Set(base.map((row) => row.owner));
  const merged = [...base];
  for (const row of extra) {
    if (seen.has(row.owner)) continue;
    seen.add(row.owner);
    merged.push(row);
  }
  return merged;
}

async function readOwnerPrograms(
  wallets: string[],
): Promise<Map<string, string | null>> {
  const programs = new Map<string, string | null>();
  try {
    const infos = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getMultipleParsedAccounts(
        wallets.map((wallet) => new PublicKey(wallet)),
      );
    });
    wallets.forEach((wallet, index) => {
      programs.set(wallet, infos.value[index]?.owner?.toBase58() ?? null);
    });
  } catch {
    for (const wallet of wallets) programs.set(wallet, null);
  }
  return programs;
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
  const sellerShare =
    parsed.mode === "partial" ? parsed.partialShareBps : parsed.shareSoldBps;
  const sellers = await selectSellers({
    mint: market.mint,
    decimals: market.decimals,
    supplyAtoms: market.supplyAtoms,
    shareSoldBps: sellerShare,
    wallets: parsed.wallets,
    preset: parsed.preset,
    market: holderMarket(market),
  });
  if (!sellers.ok) return sellers;

  if (parsed.mode === "twap" || parsed.mode === "partial") {
    return runWhatIfScenario({
      market,
      preset: parsed.preset,
      mode: parsed.mode,
      shareSoldBps: parsed.shareSoldBps,
      partialShareBps: parsed.partialShareBps,
      durationMinutes: parsed.durationMinutes,
      chunkCount: parsed.chunkCount,
      absorbOrganicBuys: parsed.absorbOrganicBuys,
      organicBuyLookbackSeconds: parsed.organicBuyLookbackSeconds,
      candleCount: parsed.candleCount,
      bags: bagsFromSellers(sellers.sellers, market.decimals),
      sellers: sellers.sellers,
      excluded: sellers.excluded,
    });
  }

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
  const solUsd = await withDeadline(loadSolUsd(), 1_000, undefined);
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
      excluded: sellers.excluded,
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
      ...(parsed.mode === "instant" ? { mode: "instant" as const } : {}),
    },
  };
}

export function whatIfHttpStatus(result: WhatIfResult): number {
  if (result.ok) return 200;
  if (result.error.code === "quote-failure") return 502;
  return 400;
}
