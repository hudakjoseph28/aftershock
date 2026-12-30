import { PublicKey } from "@solana/web3.js";
import type { LiveHolder } from "./contract";
import {
  DAMM_V2_POOL_AUTHORITY,
  DBC_POOL_AUTHORITY,
  HOLDER_CACHE_MS,
  INCINERATOR,
  RUGCHECK_REPORT_BASE,
  SYSTEM_PROGRAM_ID,
} from "./constants";
import { atomsToUi, supplyShareBps } from "./amounts";
import { readCache, readFreshCache, writeCache } from "./cache";
import { ensureMainnet, fetchJson, withRpcRetry } from "./rpc";
import type { HolderLoad, ResolvedLiveMarket, SectionFreshness } from "./types";

interface RugcheckHolder {
  address?: string;
  owner?: string;
  amount?: number | string;
  pct?: number;
  decimals?: number;
  uiAmount?: number;
  uiAmountString?: string;
}

interface RugcheckMarket {
  pubkey?: string;
  liquidityA?: string;
  liquidityB?: string;
}

interface RugcheckKnownAccount {
  name?: string;
  type?: string;
}

interface RugcheckReport {
  topHolders?: RugcheckHolder[];
  totalHolders?: number;
  markets?: RugcheckMarket[];
  knownAccounts?: Record<string, RugcheckKnownAccount>;
  fileMeta?: { image?: string };
  tokenMeta?: { image?: string };
}

export interface ParsedHolderReport {
  holders: LiveHolder[];
  inventory: LiveHolder[];
  totalHolders?: number;
  imageUrl?: string;
}

function inventoryReason(
  owner: string,
  tokenAccount: string,
  market: ResolvedLiveMarket,
  excluded: Set<string>,
): string | null {
  if (owner === DBC_POOL_AUTHORITY || tokenAccount === market.baseVault) {
    return "Curve vault";
  }
  if (owner === DAMM_V2_POOL_AUTHORITY) {
    return "DAMM vault";
  }
  if (owner === INCINERATOR) {
    return "Burn";
  }
  if (
    excluded.has(owner) ||
    excluded.has(tokenAccount) ||
    owner === market.dbcPoolAddress ||
    owner === market.dammV2PoolAddress ||
    owner === market.activePoolAddress ||
    tokenAccount === market.quoteVault ||
    tokenAccount === market.dammBaseVault ||
    tokenAccount === market.dammQuoteVault
  ) {
    return "Pool inventory";
  }
  return null;
}

function excludedAccounts(
  market: ResolvedLiveMarket,
  report: RugcheckReport,
): Set<string> {
  const excluded = new Set<string>(
    [
      DBC_POOL_AUTHORITY,
      DAMM_V2_POOL_AUTHORITY,
      INCINERATOR,
      SYSTEM_PROGRAM_ID,
      market.dbcPoolAddress,
      market.dammV2PoolAddress,
      market.activePoolAddress,
      market.baseVault,
      market.quoteVault,
      market.dammBaseVault,
      market.dammQuoteVault,
    ].filter((value): value is string => Boolean(value)),
  );
  for (const row of report.markets ?? []) {
    if (row.pubkey) excluded.add(row.pubkey);
    if (row.liquidityA) excluded.add(row.liquidityA);
    if (row.liquidityB) excluded.add(row.liquidityB);
  }
  for (const [address, info] of Object.entries(report.knownAccounts ?? {})) {
    const kind = (info.type ?? "").toUpperCase();
    if (kind === "AMM" || kind === "LOCKER") {
      excluded.add(address);
    }
  }
  return excluded;
}

function holderAmountAtoms(row: RugcheckHolder, decimals: number): bigint {
  if (typeof row.amount === "string" && /^\d+$/.test(row.amount)) {
    return BigInt(row.amount);
  }
  if (typeof row.amount === "number" && Number.isFinite(row.amount)) {
    return BigInt(Math.round(row.amount));
  }
  if (row.uiAmountString) {
    const [whole, frac = ""] = row.uiAmountString.split(".");
    return (
      BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) +
      BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0")
    );
  }
  return BigInt(0);
}

export function parseRugcheckHolders(
  report: RugcheckReport,
  market: ResolvedLiveMarket,
  decimals: number,
  supplyAtoms: bigint,
): ParsedHolderReport {
  const excluded = excludedAccounts(market, report);
  const holdersByOwner = new Map<
    string,
    { amount: bigint; tokenAccount?: string }
  >();
  const inventory: LiveHolder[] = [];

  for (const row of report.topHolders ?? []) {
    const tokenAccount = row.address ?? "";
    const owner = row.owner || tokenAccount;
    if (!owner) continue;
    const atoms = holderAmountAtoms(row, decimals);
    if (atoms <= BigInt(0)) continue;
    const label = inventoryReason(owner, tokenAccount, market, excluded);
    const amountUi = atomsToUi(atoms, decimals);
    const share = supplyShareBps(atoms, supplyAtoms);
    if (label) {
      inventory.push({
        owner,
        tokenAccount: tokenAccount || undefined,
        amount: amountUi,
        supplyShareBps: share,
        label,
        isPoolInventory: true,
      });
      continue;
    }
    const existing = holdersByOwner.get(owner);
    if (existing) {
      existing.amount += atoms;
    } else {
      holdersByOwner.set(owner, {
        amount: atoms,
        tokenAccount: tokenAccount || undefined,
      });
    }
  }

  const holders: LiveHolder[] = [];
  for (const [owner, row] of holdersByOwner) {
    holders.push({
      owner,
      tokenAccount: row.tokenAccount,
      amount: atomsToUi(row.amount, decimals),
      supplyShareBps: supplyShareBps(row.amount, supplyAtoms),
      isPoolInventory: false,
    });
  }
  holders.sort((a, b) => b.supplyShareBps - a.supplyShareBps);

  const imageUrl =
    report.fileMeta?.image?.trim() || report.tokenMeta?.image?.trim() || undefined;

  return {
    holders,
    inventory,
    totalHolders:
      typeof report.totalHolders === "number" ? report.totalHolders : undefined,
    imageUrl,
  };
}

async function readCreatorBalance(
  creator: string,
  mint: string,
  decimals: number,
  supplyAtoms: bigint,
): Promise<LiveHolder | null> {
  try {
    const connection = await ensureMainnet();
    const accounts = await withRpcRetry(() =>
      connection.getTokenAccountsByOwner(new PublicKey(creator), {
        mint: new PublicKey(mint),
      }),
    );
    let atoms = BigInt(0);
    let tokenAccount: string | undefined;
    for (const row of accounts.value) {
      const data = row.account.data;
      if (data.length < 72) continue;
      atoms += BigInt(data.readBigUInt64LE(64).toString());
      tokenAccount ??= row.pubkey.toBase58();
    }
    return {
      owner: creator,
      tokenAccount,
      amount: atomsToUi(atoms, decimals),
      supplyShareBps: supplyShareBps(atoms, supplyAtoms),
      label: "Dev bag",
      isPoolInventory: false,
    };
  } catch {
    return null;
  }
}

function unknownHolders(reason: string): HolderLoad {
  return {
    holders: [],
    inventory: [],
    freshness: {
      status: "unknown",
      fetchedAtUnix: null,
      reason,
    },
  };
}

function staleOrUnknown(cacheKey: string, reason: string): HolderLoad {
  const stale = readCache<{
    holders: LiveHolder[];
    inventory: LiveHolder[];
    totalHolders?: number;
    imageUrl?: string;
  }>(cacheKey, Number.POSITIVE_INFINITY);
  if (stale) {
    return {
      holders: stale.value.holders,
      inventory: stale.value.inventory,
      totalHolders: stale.value.totalHolders,
      imageUrl: stale.value.imageUrl,
      freshness: {
        status: "stale",
        fetchedAtUnix: stale.fetchedAtUnix,
        source: stale.source,
        reason,
      },
    };
  }
  return unknownHolders(reason);
}

async function fetchRugcheckReport(mint: string): Promise<RugcheckReport> {
  const url = `${RUGCHECK_REPORT_BASE}/${mint}/report`;
  const response = await fetchJson(url, { timeoutMs: 8_000 });
  if (response.status !== 200 || !response.body || typeof response.body !== "object") {
    throw new Error(`RugCheck holder report HTTP ${response.status}.`);
  }
  return response.body as RugcheckReport;
}

export async function loadHolders(
  market: ResolvedLiveMarket,
  decimals: number,
  supplyAtoms: bigint,
): Promise<HolderLoad> {
  const cacheKey = `holders:${market.mint}`;
  const fresh = readFreshCache<{
    holders: LiveHolder[];
    inventory: LiveHolder[];
    totalHolders?: number;
    imageUrl?: string;
  }>(cacheKey, HOLDER_CACHE_MS);
  if (fresh) {
    return {
      holders: fresh.value.holders,
      inventory: fresh.value.inventory,
      totalHolders: fresh.value.totalHolders,
      imageUrl: fresh.value.imageUrl,
      freshness: {
        status: "ok",
        fetchedAtUnix: fresh.fetchedAtUnix,
        source: fresh.source,
      },
    };
  }

  try {
    const report = await fetchRugcheckReport(market.mint);
    const parsed = parseRugcheckHolders(report, market, decimals, supplyAtoms);
    const holders = [...parsed.holders];

    if (market.creator) {
      const creator = await readCreatorBalance(
        market.creator,
        market.mint,
        decimals,
        supplyAtoms,
      );
      const existing = holders.findIndex((row) => row.owner === market.creator);
      if (creator) {
        if (existing >= 0) {
          holders[existing] = { ...holders[existing], ...creator, label: "Dev bag" };
        } else if (creator.supplyShareBps > 0 || Number(creator.amount) > 0) {
          holders.push(creator);
        } else {
          holders.push({ ...creator, label: "Dev bag" });
        }
      } else if (existing >= 0) {
        holders[existing] = { ...holders[existing], label: "Dev bag" };
      } else {
        holders.push({
          owner: market.creator,
          amount: "0",
          supplyShareBps: 0,
          label: "Dev bag",
          isPoolInventory: false,
        });
      }
    }

    holders.sort((a, b) => {
      if (a.label === "Dev bag") return -1;
      if (b.label === "Dev bag") return 1;
      return b.supplyShareBps - a.supplyShareBps;
    });

    const stored = writeCache(
      cacheKey,
      {
        holders,
        inventory: parsed.inventory,
        totalHolders: parsed.totalHolders,
        imageUrl: parsed.imageUrl,
      },
      "rugcheck-report",
    );
    return {
      holders,
      inventory: parsed.inventory,
      totalHolders: parsed.totalHolders,
      imageUrl: parsed.imageUrl,
      freshness: {
        status: "ok",
        fetchedAtUnix: stored.fetchedAtUnix,
        source: stored.source,
      },
    };
  } catch (error) {
    const reason =
      error instanceof Error
        ? error.message
        : "Holder snapshot failed.";
    return staleOrUnknown(
      cacheKey,
      `${reason} Holder sizes stay unknown until a later lookup succeeds.`,
    );
  }
}

export function holderFreshnessUnknown(reason: string): SectionFreshness {
  return { status: "unknown", fetchedAtUnix: null, reason };
}
