import { PublicKey } from "@solana/web3.js";
import type { SuspectedBundle } from "./contract";
import { fetchJson } from "./rpc";
import { ensureMainnet, withRpcRetry } from "./rpc";
import type { LaunchBuyer } from "./creator";
import { atomsToUi } from "./amounts";
import type { ResolvedLiveMarket } from "./types";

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
  try {
    const connection = await ensureMainnet();
    const info = await withRpcRetry(() =>
      connection.getParsedAccountInfo(new PublicKey(address)),
    );
    const parsed = info.value?.data;
    if (parsed && typeof parsed === "object" && "parsed" in parsed) {
      const owner = (parsed.parsed as { info?: { owner?: string } }).info?.owner;
      if (owner) return owner;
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
  const bundles: SuspectedBundle[] = [];
  try {
    const response = await fetchJson(
      `https://api.rugcheck.xyz/v1/tokens/${market.mint}/insiders/graph`,
      { timeoutMs: 8_000 },
    );
    if (response.status === 200 && Array.isArray(response.body)) {
      for (const network of response.body as InsiderNetwork[]) {
        const nodes = (network.nodes ?? []).filter((node) => node.participant && node.id);
        if (nodes.length < 2) continue;
        const wallets = [];
        for (const node of nodes) {
          const owner = await resolveOwner(node.id!);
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
