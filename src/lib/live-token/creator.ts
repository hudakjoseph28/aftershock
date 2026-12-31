import { PublicKey } from "@solana/web3.js";
import type { LiveCreator } from "./contract";
import { readFreshCache, writeCache } from "./cache";
import { getDbcClient } from "./clients";
import {
  DAMM_V2_POOL_AUTHORITY,
  DBC_POOL_AUTHORITY,
  INCINERATOR,
} from "./constants";
import { ensureMainnet, fetchJson, getSignaturesForAddress, withRpcRetry } from "./rpc";
import type { ResolvedLiveMarket } from "./types";

const BAGS_PLATFORM_CREATOR = "BAGSB9TpGrZxQbEsrEznv5jXXdwyP6AXerN8aVRiAmcv";
const BAGS_CREATOR_API =
  "https://api2.bags.fm/api/v1/token-launch/creator/v3";
const LAUNCH_CACHE_MS = 6 * 60 * 60 * 1000;

export interface LaunchBuyer {
  owner: string;
  slot: number;
  signature: string;
  tokenAmount: string;
}

export interface LaunchEvidence {
  creator: LiveCreator;
  creationSlot?: number;
  creationSignature?: string;
  sameSlotBuyers: LaunchBuyer[];
}

interface BagsCreatorRow {
  wallet?: string;
  isCreator?: boolean;
  username?: string;
  providerUsername?: string | null;
  royaltyBps?: number;
}

function platformWallet(address: string | undefined): boolean {
  return address === BAGS_PLATFORM_CREATOR;
}

function poolInventoryOwner(
  owner: string,
  market: ResolvedLiveMarket,
): boolean {
  return (
    owner === DBC_POOL_AUTHORITY ||
    owner === DAMM_V2_POOL_AUTHORITY ||
    owner === INCINERATOR ||
    owner === market.dbcPoolAddress ||
    owner === market.dammV2PoolAddress ||
    owner === market.activePoolAddress ||
    owner === market.baseVault ||
    owner === market.dammBaseVault
  );
}

async function bagsCreator(mint: string): Promise<BagsCreatorRow | null> {
  try {
    const response = await fetchJson(
      `${BAGS_CREATOR_API}?tokenMint=${encodeURIComponent(mint)}`,
      { timeoutMs: 6_000 },
    );
    if (response.status !== 200 || !response.body || typeof response.body !== "object") {
      return null;
    }
    const rows = (response.body as { success?: boolean; response?: BagsCreatorRow[] })
      .response;
    if (!Array.isArray(rows)) return null;
    return rows.find((row) => row.isCreator && row.wallet) ?? null;
  } catch {
    return null;
  }
}

async function feeClaimer(market: ResolvedLiveMarket): Promise<string | undefined> {
  if (!market.dbcConfigAddress) return undefined;
  try {
    const config = await withRpcRetry(async () => {
      const client = await getDbcClient();
      return client.state.getPoolConfig(market.dbcConfigAddress!);
    });
    const claimer = config?.feeClaimer?.toBase58?.();
    return claimer || undefined;
  } catch {
    return undefined;
  }
}

async function oldestSignature(address: string): Promise<{
  signature: string;
  slot: number;
  sameSlot: string[];
} | null> {
  let before: string | undefined;
  let oldest: { signature: string; slot: number; sameSlot: string[] } | null = null;
  for (let page = 0; page < 30; page += 1) {
    const rows = await getSignaturesForAddress(new PublicKey(address), {
      limit: 1000,
      before,
    });
    if (!rows.length) break;
    const last = rows[rows.length - 1];
    oldest = {
      signature: last.signature,
      slot: last.slot,
      sameSlot: rows.filter((row) => row.slot === last.slot).map((row) => row.signature),
    };
    before = last.signature;
    if (rows.length < 1000) break;
  }
  return oldest;
}

function tokenDeltas(
  tx: {
    meta: {
      preTokenBalances?: Array<{
        owner?: string;
        mint: string;
        uiTokenAmount: { uiAmountString?: string | null };
      }> | null;
      postTokenBalances?: Array<{
        owner?: string;
        mint: string;
        uiTokenAmount: { uiAmountString?: string | null };
      }> | null;
    } | null;
  },
  mint: string,
): Map<string, number> {
  const delta = new Map<string, number>();
  for (const row of tx.meta?.preTokenBalances ?? []) {
    if (row.mint !== mint || !row.owner) continue;
    delta.set(row.owner, (delta.get(row.owner) ?? 0) - Number(row.uiTokenAmount.uiAmountString ?? 0));
  }
  for (const row of tx.meta?.postTokenBalances ?? []) {
    if (row.mint !== mint || !row.owner) continue;
    delta.set(row.owner, (delta.get(row.owner) ?? 0) + Number(row.uiTokenAmount.uiAmountString ?? 0));
  }
  return delta;
}

async function creationTrade(
  market: ResolvedLiveMarket,
): Promise<{
  slot: number;
  signature: string;
  firstBuyer?: LaunchBuyer;
  sameSlotBuyers: LaunchBuyer[];
} | null> {
  const pool = market.dbcPoolAddress ?? market.activePoolAddress;
  const oldest = await oldestSignature(pool);
  if (!oldest) return null;
  const creation = await withRpcRetry(async () => {
    const connection = await ensureMainnet();
    return connection.getParsedTransaction(oldest.signature, {
      maxSupportedTransactionVersion: 0,
    });
  });
  if (!creation) return null;
  const buyers: LaunchBuyer[] = [];
  const consider = (
    signature: string,
    slot: number,
    tx: NonNullable<typeof creation>,
  ) => {
    for (const [owner, amount] of tokenDeltas(tx, market.mint)) {
      if (amount <= 0) continue;
      if (owner === market.creator || platformWallet(owner)) continue;
      if (poolInventoryOwner(owner, market)) continue;
      buyers.push({
        owner,
        slot,
        signature,
        tokenAmount: String(amount),
      });
    }
  };
  consider(oldest.signature, oldest.slot, creation);

  for (const signature of oldest.sameSlot) {
    if (signature === oldest.signature) continue;
    const tx = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: 0,
      });
    });
    if (tx) consider(signature, oldest.slot, tx);
  }

  buyers.sort((a, b) => Number(b.tokenAmount) - Number(a.tokenAmount));
  return {
    slot: oldest.slot,
    signature: oldest.signature,
    firstBuyer: buyers[0],
    sameSlotBuyers: buyers,
  };
}

export async function loadLaunchEvidence(
  market: ResolvedLiveMarket,
): Promise<LaunchEvidence> {
  const cacheKey = `launch:v2:${market.mint}`;
  const fresh = readFreshCache<LaunchEvidence>(cacheKey, LAUNCH_CACHE_MS);
  if (fresh) return fresh.value;

  const evidence: string[] = [];
  const bagsPromise = market.mint.endsWith("BAGS")
    ? bagsCreator(market.mint)
    : Promise.resolve(null);
  const claimerPromise = feeClaimer(market);
  const launchPromise = creationTrade(market).catch(() => null);
  const bags = await bagsPromise;
  if (bags?.wallet) {
    evidence.push(
      `Bags creator API named ${bags.wallet}${bags.providerUsername || bags.username ? ` (${bags.providerUsername || bags.username})` : ""}.`,
    );
  } else if (market.mint.endsWith("BAGS")) {
    evidence.push("Bags creator API did not return a creator wallet.");
  }

  if (market.creator) {
    evidence.push(`DBC pool creator is ${market.creator}.`);
  }

  const claimer = await claimerPromise;
  if (claimer) evidence.push(`DBC fee claimer is ${claimer}.`);

  // Bags already named the creator. Do not hold that answer on a slow
  // creation-trade scan; bundles can pick up same-slot buyers on the next read.
  let launch: Awaited<ReturnType<typeof creationTrade>> = null;
  if (bags?.wallet && !platformWallet(bags.wallet)) {
    launch = await Promise.race([
      launchPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_500)),
    ]);
  } else {
    launch = await launchPromise;
  }
  if (!launch) {
    evidence.push("Creation transaction lookup failed.");
  }
  if (launch?.firstBuyer) {
    evidence.push(
      `First buyer in the creation transaction is ${launch.firstBuyer.owner}, slot ${launch.slot}.`,
    );
  }

  let wallet: string | undefined;
  let source: LiveCreator["source"] = "unknown";
  if (bags?.wallet && !platformWallet(bags.wallet)) {
    wallet = bags.wallet;
    source = "bags-api";
  } else if (market.creator && !platformWallet(market.creator)) {
    wallet = market.creator;
    source = "dbc-pool";
  } else if (launch?.firstBuyer) {
    wallet = launch.firstBuyer.owner;
    source = "creation-first-buyer";
  } else if (claimer && !platformWallet(claimer)) {
    wallet = claimer;
    source = "fee-claimer";
  }

  const creator: LiveCreator = wallet
    ? {
        status: "known",
        wallet,
        source,
        poolCreator: market.creator,
        feeClaimer: claimer,
        holdingStatus: "unknown",
        evidence,
      }
    : {
        status: "unknown",
        source: "unknown",
        poolCreator: market.creator,
        feeClaimer: claimer,
        holdingStatus: "unknown",
        evidence: evidence.length
          ? evidence
          : ["No creator wallet could be identified."],
      };

  const value: LaunchEvidence = {
    creator,
    creationSlot: launch?.slot,
    creationSignature: launch?.signature,
    sameSlotBuyers: launch?.sameSlotBuyers ?? [],
  };
  writeCache(cacheKey, value, "launch-evidence");
  return value;
}
