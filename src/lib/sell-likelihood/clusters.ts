import type { SuspectedBundle } from "@/lib/live-token/contract";
import type { TapeTrade } from "@/lib/market-tape/types";
import type { LinkedCluster } from "./types";

export interface ClusterPass {
  known: boolean;
  byWallet: Map<string, LinkedCluster[]>;
}

function clusterId(kind: LinkedCluster["kind"], wallets: string[]): string {
  return `${kind}:${[...wallets].sort().join(",")}`;
}

function addCluster(
  byWallet: Map<string, LinkedCluster[]>,
  cluster: LinkedCluster,
): void {
  if (cluster.wallets.length < 2 || cluster.evidence.length === 0) {
    return;
  }
  for (const wallet of cluster.wallets) {
    const list = byWallet.get(wallet) ?? [];
    if (!list.some((row) => row.id === cluster.id)) {
      list.push(cluster);
    }
    byWallet.set(wallet, list);
  }
}

export function detectLinkedClusters(args: {
  wallets: string[];
  fundingByWallet: Map<string, string | null>;
  fundingKnown: boolean;
  trades: TapeTrade[];
  tapeKnown: boolean;
  bundles: SuspectedBundle[];
  bundlesKnown: boolean;
  symbol?: string;
}): ClusterPass {
  const peer = new Set(args.wallets);
  const byWallet = new Map<string, LinkedCluster[]>();
  for (const wallet of args.wallets) {
    byWallet.set(wallet, []);
  }

  const anyKnown = args.fundingKnown || args.tapeKnown || args.bundlesKnown;
  if (!anyKnown) {
    return { known: false, byWallet };
  }

  if (args.fundingKnown) {
    const groups = new Map<string, string[]>();
    for (const wallet of args.wallets) {
      const funder = args.fundingByWallet.get(wallet);
      if (!funder) continue;
      const list = groups.get(funder) ?? [];
      list.push(wallet);
      groups.set(funder, list);
    }
    for (const [funder, members] of groups) {
      const unique = [...new Set(members)];
      if (unique.length < 2) continue;
      addCluster(byWallet, {
        id: clusterId("shared-funder", unique),
        kind: "shared-funder",
        wallets: unique,
        evidence: [
          `Both wallets received their first SOL from ${funder}.`.replace(
            "Both wallets",
            unique.length === 2 ? "Both wallets" : `${unique.length} wallets`,
          ),
        ],
      });
    }
  }

  if (args.tapeKnown) {
    const buysByBlock = new Map<number, Map<string, TapeTrade>>();
    for (const trade of args.trades) {
      if (trade.side !== "buy") continue;
      if (!peer.has(trade.wallet)) continue;
      if (!Number.isFinite(trade.blockNumber) || trade.blockNumber <= 0) continue;
      const block = buysByBlock.get(trade.blockNumber) ?? new Map<string, TapeTrade>();
      if (!block.has(trade.wallet)) block.set(trade.wallet, trade);
      buysByBlock.set(trade.blockNumber, block);
    }
    const symbol = args.symbol?.trim() || "this coin";
    for (const [slot, buyers] of buysByBlock) {
      const wallets = [...buyers.keys()];
      if (wallets.length < 2) continue;
      addCluster(byWallet, {
        id: clusterId("same-block-buys", wallets),
        kind: "same-block-buys",
        wallets,
        evidence: [
          `${wallets.length === 2 ? "Both wallets" : `${wallets.length} wallets`} bought ${symbol} in slot ${slot}.`,
        ],
      });
    }
  }

  if (args.bundlesKnown) {
    for (const bundle of args.bundles) {
      if (!bundle.evidence.length) continue;
      const wallets = [
        ...new Set(
          bundle.wallets
            .map((row) => row.owner)
            .filter((owner) => peer.has(owner)),
        ),
      ];
      if (wallets.length < 2) continue;
      addCluster(byWallet, {
        id: clusterId("bundle", wallets),
        kind: "bundle",
        wallets,
        evidence: [...bundle.evidence],
      });
    }
  }

  return { known: true, byWallet };
}

export function clusterStrength(
  clusters: LinkedCluster[] | null,
): "unknown" | "none" | "shared-funder" | "coordinated" {
  if (clusters === null) return "unknown";
  if (clusters.some((row) => row.kind === "bundle" || row.kind === "same-block-buys")) {
    return "coordinated";
  }
  if (clusters.some((row) => row.kind === "shared-funder")) {
    return "shared-funder";
  }
  return "none";
}
