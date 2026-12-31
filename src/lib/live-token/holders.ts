import { PublicKey } from "@solana/web3.js";
import type { LiveHolder } from "./contract";
import {
  DAMM_V2_POOL_AUTHORITY,
  DAMM_V2_PROGRAM_ID,
  DBC_POOL_AUTHORITY,
  DBC_PROGRAM_ID,
  DLMM_PROGRAM_ID,
  HOLDER_CACHE_MS,
  INCINERATOR,
  JUPITER_LOCK_PROGRAM_ID,
  METEORA_ALPHA_VAULT_PROGRAM_ID,
  METEORA_VAULT_PROGRAM_ID,
  RUGCHECK_REPORT_BASE,
  STREAMFLOW_PROGRAM_ID,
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
  lockerOwners?: Record<string, unknown> | string[];
  fileMeta?: { image?: string };
  tokenMeta?: { image?: string };
}

const PROGRAM_OWNED_EXCLUSIONS = new Set([
  DBC_PROGRAM_ID,
  DAMM_V2_PROGRAM_ID,
  DLMM_PROGRAM_ID,
  STREAMFLOW_PROGRAM_ID,
  JUPITER_LOCK_PROGRAM_ID,
  METEORA_VAULT_PROGRAM_ID,
  METEORA_ALPHA_VAULT_PROGRAM_ID,
]);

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
  labels: Map<string, string>,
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
    return labels.get(owner) ?? labels.get(tokenAccount) ?? "Pool inventory";
  }
  return null;
}

function classifyKnownAccount(info: RugcheckKnownAccount): string | null {
  const kind = (info.type ?? "").toUpperCase();
  const name = (info.name ?? "").toUpperCase();
  if (kind === "CREATOR") {
    return null;
  }
  if (
    kind === "LOCKER" ||
    name.includes("LOCK") ||
    name.includes("STAKE")
  ) {
    return "Locker";
  }
  if (kind.includes("VEST") || name.includes("VEST")) {
    return "Vesting";
  }
  if (
    kind === "AMM" ||
    kind === "LP" ||
    name.includes("POOL") ||
    name.includes("VAULT") ||
    name.includes("POSITION") ||
    name.includes("LP")
  ) {
    return "LP account";
  }
  if (kind) {
    return "Pool inventory";
  }
  return null;
}

export function unsellableOwnerReason(
  owner: string,
  ownerProgram: string | null,
): string | null {
  try {
    if (!PublicKey.isOnCurve(new PublicKey(owner).toBytes())) {
      return "Locker or program account";
    }
  } catch {
    return "Locker or program account";
  }
  if (ownerProgram && ownerProgram !== SYSTEM_PROGRAM_ID) {
    if (PROGRAM_OWNED_EXCLUSIONS.has(ownerProgram)) {
      return ownerProgram === STREAMFLOW_PROGRAM_ID ||
        ownerProgram === JUPITER_LOCK_PROGRAM_ID
        ? "Vesting"
        : "LP account";
    }
    return "Locker or program account";
  }
  return null;
}

function excludedAccounts(
  market: ResolvedLiveMarket,
  report: RugcheckReport,
): { excluded: Set<string>; labels: Map<string, string> } {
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
  const labels = new Map<string, string>();
  for (const [address, info] of Object.entries(report.knownAccounts ?? {})) {
    const label = classifyKnownAccount(info);
    if (label) {
      excluded.add(address);
      labels.set(address, label);
    }
  }
  const lockerOwners = report.lockerOwners;
  if (Array.isArray(lockerOwners)) {
    for (const owner of lockerOwners) {
      if (typeof owner === "string") {
        excluded.add(owner);
        labels.set(owner, "Locker");
      }
    }
  } else if (lockerOwners && typeof lockerOwners === "object") {
    for (const owner of Object.keys(lockerOwners)) {
      excluded.add(owner);
      labels.set(owner, "Locker");
    }
  }
  return { excluded, labels };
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
  const { excluded, labels } = excludedAccounts(market, report);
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
    const label = inventoryReason(owner, tokenAccount, market, excluded, labels);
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

async function excludeNonSellableHolders(
  holders: LiveHolder[],
  inventory: LiveHolder[],
): Promise<void> {
  const candidates = holders.filter((row) => row.label !== "Dev bag");
  if (candidates.length === 0) {
    return;
  }
  try {
    const connection = await ensureMainnet();
    const keys: string[] = [];
    for (const row of candidates) {
      if (row.tokenAccount) keys.push(row.tokenAccount);
      keys.push(row.owner);
    }
    const unique = [...new Set(keys)];
    const infos = await withRpcRetry(() =>
      connection.getMultipleParsedAccounts(
        unique.map((key) => new PublicKey(key)),
      ),
    );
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
      const reason =
        tokenAccountInfo?.state === "frozen"
          ? "Frozen"
          : unsellableOwnerReason(row.owner, ownerProgram);
      if (!reason) continue;
      holders.splice(i, 1);
      inventory.push({
        ...row,
        label: reason,
        isPoolInventory: true,
      });
    }
  } catch {
    // Keep the RugCheck classification when the owner lookup fails.
  }
}

async function attachCreatorHolding(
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
    const connection = await ensureMainnet();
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
      const info = await withRpcRetry(() => connection.getAccountInfo(ata));
      if (!info || info.data.length < 72) continue;
      ataAtoms += BigInt(info.data.readBigUInt64LE(64).toString());
      ataAccount ??= ata.toBase58();
    }
    const ataBag: LiveHolder = {
      owner: creator,
      tokenAccount: ataAccount,
      amount: atomsToUi(ataAtoms, decimals),
      supplyShareBps: supplyShareBps(ataAtoms, supplyAtoms),
      label: "Dev bag",
      isPoolInventory: false,
    };
    writeCache(creatorKey, ataBag, "rpc");
    return ataBag;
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
  const cacheKey = `holders:v2:${market.mint}`;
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
      holders,
      inventory,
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
      "rugcheck-report",
    );
    return {
      holders,
      inventory,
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
