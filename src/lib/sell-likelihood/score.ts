import type {
  CostBasis,
  FundingSource,
  LinkedCluster,
  SellHistory,
} from "./types";
import { clusterStrength } from "./clusters";

export interface SellLikelihoodResult {
  sellLikelihood: number | null;
  sellLikelihoodReasons: string[];
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function pnlPoints(multiple: number | null): number | null {
  if (multiple === null || !Number.isFinite(multiple)) return null;
  if (multiple <= 1) return 0;
  if (multiple >= 5) return 30;
  return ((multiple - 1) / 4) * 30;
}

function sellHistoryPoints(history: SellHistory): number | null {
  if (history.status !== "ok" || history.hasSold === null || history.soldShareBps === null) {
    return null;
  }
  if (!history.hasSold) return 0;
  return (Math.max(0, Math.min(10_000, history.soldShareBps)) / 10_000) * 25;
}

function fundingPoints(funding: FundingSource): number | null {
  if (funding.status !== "known" || funding.kind === "unknown") return null;
  if (
    funding.kind === "creator" ||
    funding.kind === "mixer" ||
    funding.kind === "fresh-hop"
  ) {
    return 15;
  }
  if (funding.kind === "top-holder") return 8;
  return 0;
}

function clusterPoints(clusters: LinkedCluster[] | null): number | null {
  const strength = clusterStrength(clusters);
  if (strength === "unknown") return null;
  if (strength === "coordinated") return 20;
  if (strength === "shared-funder") return 10;
  return 0;
}

function concentrationPoints(supplyShareBps: number | null): number | null {
  if (supplyShareBps === null || !Number.isFinite(supplyShareBps)) return null;
  const share = supplyShareBps / 10_000;
  if (share < 0.01) return 0;
  if (share >= 0.1) return 10;
  return (share / 0.1) * 10;
}

function pctFromBps(bps: number): number {
  return Math.round(bps / 100);
}

export function scoreSellLikelihood(args: {
  costBasis: CostBasis;
  unrealizedPnlMultiple: number | null;
  sellHistory: SellHistory;
  fundingSource: FundingSource;
  linkedClusters: LinkedCluster[] | null;
  supplyShareBps: number | null;
  heliusConfigured?: boolean;
}): SellLikelihoodResult {
  const costUnknown =
    args.costBasis.status !== "estimated" || args.unrealizedPnlMultiple === null;
  const historyUnknown = args.sellHistory.status !== "ok";
  const clustersUnknown = args.linkedClusters === null;
  if (costUnknown && historyUnknown && clustersUnknown) {
    return { sellLikelihood: null, sellLikelihoodReasons: [] };
  }

  const reasons: string[] = [];
  let score = 0;

  const pnl = pnlPoints(args.unrealizedPnlMultiple);
  if (pnl !== null) {
    score += pnl;
    if (args.unrealizedPnlMultiple !== null) {
      reasons.push(`Unrealized PnL multiple is ${args.unrealizedPnlMultiple.toFixed(2)}.`);
    }
  }

  const history = sellHistoryPoints(args.sellHistory);
  if (history !== null) {
    score += history;
    if (args.sellHistory.hasSold && args.sellHistory.soldShareBps !== null) {
      reasons.push(
        `Already sold ${pctFromBps(args.sellHistory.soldShareBps)}% of the observed bag on this coin.`,
      );
    }
  }

  const funding = fundingPoints(args.fundingSource);
  if (funding !== null) {
    score += funding;
    if (funding >= 15) {
      reasons.push(args.fundingSource.label ?? "Funding source looks coordinated.");
    } else if (funding >= 8) {
      reasons.push("Funded by another top holder.");
    }
  } else if (!args.heliusConfigured) {
    reasons.push("Funding source unknown on the keyless path.");
  }

  const clusters = clusterPoints(args.linkedClusters);
  if (clusters !== null && args.linkedClusters) {
    score += clusters;
    const coordinated = args.linkedClusters.find(
      (row) => row.kind === "bundle" || row.kind === "same-block-buys",
    );
    if (coordinated) {
      const others = Math.max(0, coordinated.wallets.length - 1);
      reasons.push(
        coordinated.kind === "bundle"
          ? `Bundle cluster with ${others} other wallet${others === 1 ? "" : "s"}.`
          : `Same-block buy cluster with ${others} other wallet${others === 1 ? "" : "s"}.`,
      );
    } else if (clusters >= 10) {
      reasons.push("Shared-funder cluster with another wallet.");
    }
  }

  const concentration = concentrationPoints(args.supplyShareBps);
  if (concentration !== null) {
    score += concentration;
    if (concentration > 0 && args.supplyShareBps !== null) {
      reasons.push(
        `Sellable bag is ${(args.supplyShareBps / 100).toFixed(1)}% of supply.`,
      );
    }
  }

  return {
    sellLikelihood: clampScore(score),
    sellLikelihoodReasons: reasons,
  };
}
