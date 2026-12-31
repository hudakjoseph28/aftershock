import { PublicKey } from "@solana/web3.js";
import type { LiveHolder } from "./contract";
import {
  DAMM_V2_POOL_AUTHORITY,
  DBC_POOL_AUTHORITY,
  HOLDER_CACHE_MS,
  INCINERATOR,
  RUGCHECK_REPORT_BASE,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "./constants";
import { atomsToUi, supplyShareBps } from "./amounts";
import { readCache, readFreshCache, writeCache } from "./cache";
import {
  classifyHolderExclusion,
  excludedRowsFromInventory,
  pumpfunBondingCurveAddress,
  stampExcludedHolder,
  stampSellableHolder,
  type HolderExclusion,
} from "./exclusions";
import {
  ensureMainnet,
  fetchJson,
  indexedRpcAvailable,
  withIndexedRpcRetry,
  withRpcRetry,
} from "./rpc";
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
  lockerOwners?: Record<string, unknown> | string[];
  fileMeta?: { image?: string };
  tokenMeta?: { image?: string };
}

export interface ParsedHolderReport {
  holders: LiveHolder[];
  inventory: LiveHolder[];
  totalHolders?: number;
  imageUrl?: string;
}

function inventoryExclusion(
  owner: string,
  tokenAccount: string,
  market: ResolvedLiveMarket,
  excluded: Set<string>,
  known: Map<string, RugcheckKnownAccount>,
): HolderExclusion | null {
  const info = known.get(owner) ?? known.get(tokenAccount);
  return classifyHolderExclusion({
    owner,
    tokenAccount,
    market,
    extraExcluded: excluded,
    knownName: info?.name,
    knownType: info?.type,
  });
}

export function unsellableOwnerReason(
  owner: string,
  ownerProgram: string | null,
): string | null {
  const exclusion = classifyHolderExclusion({ owner, ownerProgram });
  return exclusion?.label ?? null;
}

function excludedAccounts(
  market: ResolvedLiveMarket,
  report: RugcheckReport,
): { excluded: Set<string>; known: Map<string, RugcheckKnownAccount> } {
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
  const known = new Map<string, RugcheckKnownAccount>();
  for (const [address, info] of Object.entries(report.knownAccounts ?? {})) {
    known.set(address, info);
    const classified = classifyHolderExclusion({
      owner: address,
      knownName: info.name,
      knownType: info.type,
    });
    if (classified) {
      excluded.add(address);
    }
  }
  const curve = pumpfunBondingCurveAddress(market.mint);
  if (curve) excluded.add(curve);
  const lockerOwners = report.lockerOwners;
  if (Array.isArray(lockerOwners)) {
    for (const owner of lockerOwners) {
      if (typeof owner === "string") {
        excluded.add(owner);
        known.set(owner, known.get(owner) ?? { name: "Locker", type: "LOCKER" });
      }
    }
  } else if (lockerOwners && typeof lockerOwners === "object") {
    for (const owner of Object.keys(lockerOwners)) {
      excluded.add(owner);
      known.set(owner, known.get(owner) ?? { name: "Locker", type: "LOCKER" });
    }
  }
  return { excluded, known };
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
  const { excluded, known } = excludedAccounts(market, report);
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
    const exclusion = inventoryExclusion(
      owner,
      tokenAccount,
      market,
      excluded,
      known,
    );
    const amountUi = atomsToUi(atoms, decimals);
    const share = supplyShareBps(atoms, supplyAtoms);
    if (exclusion) {
      inventory.push(
        stampExcludedHolder(
          {
            owner,
            tokenAccount: tokenAccount || undefined,
            amount: amountUi,
            supplyShareBps: share,
            isPoolInventory: true,
          },
          exclusion,
        ),
      );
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
    holders.push(
      stampSellableHolder({
        owner,
        tokenAccount: row.tokenAccount,
        amount: atomsToUi(row.amount, decimals),
        supplyShareBps: supplyShareBps(row.amount, supplyAtoms),
        isPoolInventory: false,
      }),
    );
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

async function excludeNonSellableHolders(
  holders: LiveHolder[],
  inventory: LiveHolder[],
): Promise<void> {
  const candidates = holders.filter((row) => row.label !== "Dev bag");
  if (candidates.length === 0) {
    return;
  }
  try {
    if (!indexedRpcAvailable()) {
      return;
    }
    const keys: string[] = [];
    for (const row of candidates) {
      if (row.tokenAccount) keys.push(row.tokenAccount);
      keys.push(row.owner);
    }
    const unique = [...new Set(keys)];
    const infos = await withIndexedRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getMultipleParsedAccounts(
        unique.map((key) => new PublicKey(key)),
      );
    });
    const byKey = new Map(unique.map((key, index) => [key, infos.value[index]]));
    for (let i = holders.length - 1; i >= 0; i -= 1) {
      const row = holders[i];
      if (row.label === "Dev bag") continue;
      const tokenInfo = row.tokenAccount ? byKey.get(row.tokenAccount) : null;
      const parsed = tokenInfo?.data;
      const tokenAccountInfo =
        parsed && typeof parsed === "object" && "parsed" in parsed
          ? (parsed.parsed as { info?: { state?: string } }).info
          : undefined;
      const ownerInfo = byKey.get(row.owner);
      const ownerProgram = ownerInfo?.owner?.toBase58() ?? null;
      const tokenAccountProgram = tokenInfo?.owner?.toBase58() ?? null;
      const exclusion = classifyHolderExclusion({
        owner: row.owner,
        tokenAccount: row.tokenAccount,
        ownerProgram,
        tokenAccountProgram,
        frozen: tokenAccountInfo?.state === "frozen",
        knownName: row.label,
      });
      if (!exclusion) continue;
      holders.splice(i, 1);
      inventory.push(stampExcludedHolder(row, exclusion));
    }
  } catch {
    // Keep the RugCheck classification when the owner lookup fails.
  }
}

export async function attachCreatorHolding(
  holders: LiveHolder[],
  market: ResolvedLiveMarket,
  decimals: number,
  supplyAtoms: bigint,
): Promise<void> {
  for (const row of holders) {
    if (row.label === "Dev bag" && row.owner !== market.creator) {
      row.label = undefined;
    }
  }
  if (!market.creator) {
    return;
  }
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
    } else {
      holders.push({ ...creator, label: "Dev bag" });
    }
  } else if (existing >= 0) {
    holders[existing] = { ...holders[existing], label: "Dev bag" };
  }
  holders.sort((a, b) => {
    if (a.label === "Dev bag") return -1;
    if (b.label === "Dev bag") return 1;
    return b.supplyShareBps - a.supplyShareBps;
  });
}

async function readCreatorBalance(
  creator: string,
  mint: string,
  decimals: number,
  supplyAtoms: bigint,
): Promise<LiveHolder | null> {
  try {
    // publicnode rejects getTokenAccountsByOwner (403 after ~2s, and it used to
    // run on every holder load). Read the creator's associated token accounts
    // with getAccountInfo instead, cached for 5 minutes.
    const creatorKey = `creator-bag:${mint}:${creator}`;
    const cachedBag = readFreshCache<LiveHolder | null>(creatorKey, 5 * 60_000);
    if (cachedBag) return cachedBag.value;
    const ownerKey = new PublicKey(creator);
    const mintKey = new PublicKey(mint);
    let ataAtoms = BigInt(0);
    let ataAccount: string | undefined;
    for (const program of [
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    ]) {
      const ata = PublicKey.findProgramAddressSync(
        [ownerKey.toBuffer(), new PublicKey(program).toBuffer(), mintKey.toBuffer()],
        new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
      )[0];
      const info = await withRpcRetry(async () => {
        const connection = await ensureMainnet();
        return connection.getAccountInfo(ata);
      });
      if (!info || info.data.length < 72) continue;
      ataAtoms += BigInt(info.data.readBigUInt64LE(64).toString());
      ataAccount ??= ata.toBase58();
    }
    const ataBag: LiveHolder = stampSellableHolder({
      owner: creator,
      tokenAccount: ataAccount,
      amount: atomsToUi(ataAtoms, decimals),
      supplyShareBps: supplyShareBps(ataAtoms, supplyAtoms),
      label: "Dev bag",
      isPoolInventory: false,
    });
    writeCache(creatorKey, ataBag, "rpc");
    return ataBag;
  } catch {
    return null;
  }
}

function unknownHolders(reason: string): HolderLoad {
  return {
    holders: [],
    inventory: [],
    excluded: [],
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
      excluded: excludedRowsFromInventory(stale.value.inventory),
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
  let response = await fetchJson(url, { timeoutMs: 3_500 });
  if (response.status !== 200) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    response = await fetchJson(url, { timeoutMs: 3_500 });
  }
  if (response.status !== 200 || !response.body || typeof response.body !== "object") {
    throw new Error(`RugCheck holder report HTTP ${response.status}.`);
  }
  return response.body as RugcheckReport;
}

async function fetchLargestAccountHolders(
  market: ResolvedLiveMarket,
  decimals: number,
  supplyAtoms: bigint,
): Promise<ParsedHolderReport> {
  const largest = await withIndexedRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getTokenLargestAccounts(new PublicKey(market.mint));
  });
  const accounts = largest.value.slice(0, 20);
  if (accounts.length === 0) {
    throw new Error("Largest token accounts were empty.");
  }
  const infos = await withIndexedRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getMultipleParsedAccounts(
      accounts.map((row) => row.address),
    );
  });
  const holdersByOwner = new Map<string, { amount: bigint; tokenAccount?: string }>();
  for (const [index, row] of accounts.entries()) {
    const parsed = infos.value[index]?.data;
    const info =
      parsed && typeof parsed === "object" && "parsed" in parsed
        ? (parsed.parsed as { info?: { owner?: string } }).info
        : undefined;
    const owner = info?.owner;
    if (!owner) continue;
    const atoms = BigInt(row.amount);
    if (atoms <= BigInt(0)) continue;
    const existing = holdersByOwner.get(owner);
    if (existing) existing.amount += atoms;
    else holdersByOwner.set(owner, { amount: atoms, tokenAccount: row.address.toBase58() });
  }
  const holders: LiveHolder[] = [];
  for (const [owner, row] of holdersByOwner) {
    holders.push(
      stampSellableHolder({
        owner,
        tokenAccount: row.tokenAccount,
        amount: atomsToUi(row.amount, decimals),
        supplyShareBps: supplyShareBps(row.amount, supplyAtoms),
        isPoolInventory: false,
      }),
    );
  }
  holders.sort((a, b) => b.supplyShareBps - a.supplyShareBps);
  if (holders.length === 0) {
    throw new Error("Largest token accounts had no owners.");
  }
  return { holders, inventory: [] };
}

async function fetchProgramAccountHolders(
  market: ResolvedLiveMarket,
  decimals: number,
  supplyAtoms: bigint,
): Promise<ParsedHolderReport> {
  const mintInfo = await withRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getAccountInfo(new PublicKey(market.mint));
  });
  const programId =
    mintInfo?.owner.toBase58() === TOKEN_2022_PROGRAM_ID
      ? TOKEN_2022_PROGRAM_ID
      : TOKEN_PROGRAM_ID;
  const rows = await withIndexedRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getParsedProgramAccounts(new PublicKey(programId), {
      filters: [
        ...(programId === TOKEN_PROGRAM_ID ? [{ dataSize: 165 }] : []),
        { memcmp: { offset: 0, bytes: market.mint } },
      ],
    });
  });
  const holdersByOwner = new Map<string, { amount: bigint; tokenAccount?: string }>();
  for (const row of rows) {
    const parsed = row.account.data;
    const info =
      parsed && typeof parsed === "object" && "parsed" in parsed
        ? (parsed.parsed as { info?: { owner?: string; tokenAmount?: { amount?: string } } }).info
        : undefined;
    const owner = info?.owner;
    const amount = info?.tokenAmount?.amount;
    if (!owner || !amount || !/^\d+$/.test(amount)) continue;
    const atoms = BigInt(amount);
    if (atoms <= BigInt(0)) continue;
    const existing = holdersByOwner.get(owner);
    if (existing) existing.amount += atoms;
    else holdersByOwner.set(owner, { amount: atoms, tokenAccount: row.pubkey.toBase58() });
  }
  const holders: LiveHolder[] = [...holdersByOwner.entries()]
    .map(([owner, row]) =>
      stampSellableHolder({
        owner,
        tokenAccount: row.tokenAccount,
        amount: atomsToUi(row.amount, decimals),
        supplyShareBps: supplyShareBps(row.amount, supplyAtoms),
        isPoolInventory: false,
      }),
    )
    .sort((a, b) => b.supplyShareBps - a.supplyShareBps)
    .slice(0, 20);
  if (holders.length === 0) {
    throw new Error("Program token accounts had no owners.");
  }
  return { holders, inventory: [], totalHolders: holdersByOwner.size };
}

export async function loadHolders(
  market: ResolvedLiveMarket,
  decimals: number,
  supplyAtoms: bigint,
): Promise<HolderLoad> {
  const cacheKey = `holders:v3:${market.mint}`;
  const fresh = readFreshCache<{
    holders: LiveHolder[];
    inventory: LiveHolder[];
    totalHolders?: number;
    imageUrl?: string;
  }>(cacheKey, HOLDER_CACHE_MS);
  if (fresh) {
    const holders = fresh.value.holders.map((row) => ({ ...row }));
    const inventory = fresh.value.inventory.map((row) => ({ ...row }));
    // Cached rows were already filtered when first stored. Re-running the
    // owner lookup on every hit cost a failing getMultipleAccounts (~4s).
    await attachCreatorHolding(holders, market, decimals, supplyAtoms);
    return {
      holders: holders.map(stampSellableHolder),
      inventory,
      excluded: excludedRowsFromInventory(inventory),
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
    let parsed: ParsedHolderReport;
    let source = "rugcheck-report";
    try {
      const report = await fetchRugcheckReport(market.mint);
      parsed = parseRugcheckHolders(report, market, decimals, supplyAtoms);
    } catch {
      try {
        parsed = await fetchLargestAccountHolders(market, decimals, supplyAtoms);
        source = "rpc-largest-accounts";
      } catch {
        parsed = await fetchProgramAccountHolders(market, decimals, supplyAtoms);
        source = "rpc-program-accounts";
      }
    }
    const holders = [...parsed.holders];
    const inventory = [...parsed.inventory];
    await excludeNonSellableHolders(holders, inventory);
    await attachCreatorHolding(holders, market, decimals, supplyAtoms);

    const stored = writeCache(
      cacheKey,
      {
        holders,
        inventory,
        totalHolders: parsed.totalHolders,
        imageUrl: parsed.imageUrl,
      },
      source,
    );
    return {
      holders: holders.map(stampSellableHolder),
      inventory,
      excluded: excludedRowsFromInventory(inventory),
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
