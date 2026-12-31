import { PublicKey } from "@solana/web3.js";
import type { SuspectedBundle } from "./contract";
import { fetchJson } from "./rpc";
import { ensureMainnet, withRpcRetry } from "./rpc";
import type { LaunchBuyer } from "./creator";
import { atomsToUi } from "./amounts";
import type { ResolvedLiveMarket } from "./types";
import { readFreshCache, writeCache } from "./cache";
import { mapWithConcurrency } from "@/lib/engine/deadline";

const BUNDLE_CACHE_MS = 5 * 60_000;
const OWNER_CACHE_MS = 60 * 60_000;

interface InsiderNode {
  id?: string;
  participant?: boolean;
  holdings?: number;
}

interface InsiderNetwork {
  net_id?: string;
  network_type?: string;
  nodes?: InsiderNode[];
}

async function resolveOwner(address: string): Promise<string> {
  const key = `acct-owner:${address}`;
  const cached = readFreshCache<string>(key, OWNER_CACHE_MS);
  if (cached) return cached.value;
  try {
    const info = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getParsedAccountInfo(new PublicKey(address));
    });
    const parsed = info.value?.data;
    if (parsed && typeof parsed === "object" && "parsed" in parsed) {
      const owner = (parsed.parsed as { info?: { owner?: string } }).info?.owner;
      if (owner) {
        writeCache(key, owner, "rpc");
        return owner;
      }
      // Not a token account: the id is already a wallet.
      writeCache(key, address, "rpc");
    }
  } catch {
    // Keep the graph id when the account cannot be decoded.
  }
  return address;
}

export async function loadSuspectedBundles(
  market: ResolvedLiveMarket,
  sameSlotBuyers: LaunchBuyer[],
  creatorWallet: string | undefined,
  decimals: number,
): Promise<SuspectedBundle[]> {
  const cacheKey = `bundles:v2:${market.mint}:${creatorWallet ?? ""}:${sameSlotBuyers.length}`;
  const cached = readFreshCache<SuspectedBundle[]>(cacheKey, BUNDLE_CACHE_MS);
  if (cached) return cached.value;
  const bundles = await computeSuspectedBundles(
    market,
    sameSlotBuyers,
    creatorWallet,
    decimals,
  );
  writeCache(cacheKey, bundles, "bundles");
  return bundles;
}

async function computeSuspectedBundles(
  market: ResolvedLiveMarket,
  sameSlotBuyers: LaunchBuyer[],
  creatorWallet: string | undefined,
  decimals: number,
): Promise<SuspectedBundle[]> {
  const bundles: SuspectedBundle[] = [];
  try {
    const response = await fetchJson(
      `https://api.rugcheck.xyz/v1/tokens/${market.mint}/insiders/graph`,
      { timeoutMs: 6_000 },
    );
    if (response.status === 200 && Array.isArray(response.body)) {
      const networks = (response.body as InsiderNetwork[])
        .map((network) => ({
          network,
          nodes: (network.nodes ?? []).filter((node) => node.participant && node.id),
        }))
        .filter((entry) => entry.nodes.length >= 2);
      // Resolve every participant account owner in parallel (bounded), instead
      // of one sequential RPC call per node.
      const ids = [...new Set(networks.flatMap((entry) => entry.nodes.map((node) => node.id!)))];
      const owners = new Map<string, string>();
      const resolved = await mapWithConcurrency(
        ids.map((id) => async () => resolveOwner(id)),
        8,
      );
      ids.forEach((id, index) => owners.set(id, resolved[index] ?? id));
      for (const { network, nodes } of networks) {
        const wallets = [];
        for (const node of nodes) {
          const owner = owners.get(node.id!) ?? node.id!;
          if (owner === creatorWallet) continue;
          wallets.push({
            owner,
            tokenAccount: owner === node.id ? undefined : node.id,
            amount: atomsToUi(BigInt(Math.trunc(node.holdings ?? 0)), decimals),
          });
        }
        if (wallets.length < 2) continue;
        bundles.push({
          label: "Suspected bundle",
          source: "rugcheck-insider-graph",
          walletCount: wallets.length,
          wallets,
          evidence: [
            `RugCheck insider graph ${network.net_id ?? "unknown"} type ${network.network_type ?? "unknown"} links ${wallets.length} participant accounts.`,
          ],
        });
      }
    }
  } catch {
    // Same-slot evidence can still stand on its own.
  }
  const bySlot = new Map<number, LaunchBuyer[]>();
  for (const buyer of sameSlotBuyers) {
    if (buyer.owner === creatorWallet) continue;
    const list = bySlot.get(buyer.slot) ?? [];
    if (!list.some((row) => row.owner === buyer.owner)) list.push(buyer);
    bySlot.set(buyer.slot, list);
  }
  for (const [slot, buyers] of bySlot) {
    if (buyers.length < 2) continue;
    bundles.push({
      label: "Suspected bundle",
      source: "same-slot-early-buyers",
      walletCount: buyers.length,
      wallets: buyers.map((buyer) => ({
        owner: buyer.owner,
        amount: buyer.tokenAmount,
      })),
      evidence: [
        `${buyers.length} wallets received tokens in launch slot ${slot}: ${buyers
          .map((buyer) => `${buyer.owner} (${buyer.signature})`)
          .join(", ")}.`,
      ],
    });
  }
  return bundles;
}
