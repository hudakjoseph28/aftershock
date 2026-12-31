import type {
  ExcludedHolder,
  LiveCreator,
  LiveHolder,
  LiveTokenSnapshot,
  SuspectedBundle,
} from "./contract";

function expandExponent(value: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(value);
  if (!m) return value;
  const [, sign, int, frac = "", expText] = m;
  const exp = Number(expText);
  const digits = int + frac;
  const point = int.length + exp;
  let out: string;
  if (point <= 0) out = "0." + "0".repeat(-point) + digits;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = digits.slice(0, point) + "." + digits.slice(point);
  return sign + out;
}
import { excludedRowsFromInventory, stampSellableHolder } from "./exclusions";
import { supplyShareBps } from "./amounts";
import { buildHolderGroups } from "./groups";
import type { LiveTokenFreshness, SectionFreshness } from "./types";

export interface SnapshotBundle {
  snapshot: LiveTokenSnapshot;
  freshness: LiveTokenFreshness;
  fingerprint: string;
}

export interface LiveEnrichment {
  mint: string;
  decimals: number;
  supplyAtoms: string;
  holders: LiveHolder[];
  inventory: LiveHolder[];
  excluded?: ExcludedHolder[];
  holderGroups: LiveTokenSnapshot["holderGroups"];
  creator: LiveCreator;
  suspectedBundles: SuspectedBundle[];
  imageUrl?: string;
  totalHolders?: number;
  holdersFreshness: SectionFreshness;
}

export const DEFERRED_HOLDERS_REASON =
  "Holder enrichment is deferred. Call the live enrichment path to load holders.";
export const DEFERRED_CREATOR_EVIDENCE =
  "Creator lookup is deferred until the enrichment path runs.";

export function deferredCreator(poolCreator?: string): LiveCreator {
  return {
    status: "unknown",
    source: "unknown",
    poolCreator,
    holdingStatus: "unknown",
    evidence: [DEFERRED_CREATOR_EVIDENCE],
  };
}

export function deferredHoldersFreshness(): SectionFreshness {
  return {
    status: "unknown",
    fetchedAtUnix: null,
    reason: DEFERRED_HOLDERS_REASON,
  };
}

export function withCreatorHolding(
  creator: LiveCreator,
  holders: LiveHolder[],
  holderStatus: string,
): LiveCreator {
  if (creator.status !== "known" || !creator.wallet) {
    return { ...creator, holdingStatus: "unknown" };
  }
  if (holderStatus === "unknown") {
    return { ...creator, holdingStatus: "unknown" };
  }
  const row = holders.find((holder) => holder.owner === creator.wallet);
  if (!row) {
    return { ...creator, holdingStatus: "unknown" };
  }
  return {
    ...creator,
    holdingAmount: row.amount,
    holdingStatus: Number(row.amount) > 0 ? "held" : "zero",
  };
}

export function fingerprintOf(snapshot: LiveTokenSnapshot): string {
  return [
    snapshot.pool.poolAddress,
    snapshot.pool.sqrtPrice,
    snapshot.pool.quoteReserve,
    snapshot.pool.baseReserve,
    snapshot.pool.migrated ? "1" : "0",
    snapshot.candles.at(-1)?.t ?? "",
    snapshot.candles.at(-1)?.close ?? "",
    snapshot.holders.map((row) => `${row.owner}:${row.amount}`).join(","),
    snapshot.creator?.wallet ?? "",
    snapshot.creator?.status ?? "",
  ].join("|");
}

function bundleTokenAtoms(
  bundle: SuspectedBundle,
  decimals: number,
): bigint {
  return bundle.wallets.reduce((sum, wallet) => {
    const [whole, frac = ""] = expandExponent(String(wallet.amount ?? "").trim()).split(".");
    return (
      sum +
      BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) +
      BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0")
    );
  }, BigInt(0));
}

export function applyEnrichment(
  bundle: SnapshotBundle,
  enrichment: LiveEnrichment,
): SnapshotBundle {
  const supplyAtoms = BigInt(enrichment.supplyAtoms);
  const holderGroups = [...enrichment.holderGroups];
  const primaryBundle = enrichment.suspectedBundles[0];
  if (primaryBundle) {
    holderGroups.push({
      id: "suspected-bundle",
      kind: "bundle",
      label: "Suspected bundle",
      tokenAmount: primaryBundle.wallets
        .reduce((sum, wallet) => sum + Number(wallet.amount), 0)
        .toString(),
      supplyShareBps: supplyShareBps(
        bundleTokenAtoms(primaryBundle, enrichment.decimals),
        supplyAtoms,
      ),
      walletCount: primaryBundle.walletCount,
      wallets: primaryBundle.wallets,
      isPoolInventory: false,
    });
  }

  const snapshot: LiveTokenSnapshot = {
    ...bundle.snapshot,
    holders: enrichment.holders.map((row) => stampSellableHolder(row)),
    excluded:
      enrichment.excluded ?? excludedRowsFromInventory(enrichment.inventory),
    holderGroups,
    creator: withCreatorHolding(
      enrichment.creator,
      enrichment.holders,
      enrichment.holdersFreshness.status,
    ),
    suspectedBundles: enrichment.suspectedBundles,
    imageUrl: enrichment.imageUrl ?? bundle.snapshot.imageUrl,
    totalHolders: enrichment.totalHolders ?? bundle.snapshot.totalHolders,
  };

  return {
    snapshot,
    freshness: {
      ...bundle.freshness,
      holders: enrichment.holdersFreshness,
    },
    fingerprint: fingerprintOf(snapshot),
  };
}

export function holderGroupsFromLoad(
  holders: LiveHolder[],
  inventory: LiveHolder[],
  supply: string,
): LiveTokenSnapshot["holderGroups"] {
  return buildHolderGroups(holders, inventory, supply);
}
