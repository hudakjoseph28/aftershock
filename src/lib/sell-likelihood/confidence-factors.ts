import type { ConfidenceFactor } from "@/lib/wallet-confidence/score";
import { clusterStrength } from "./clusters";
import type {
  CostBasis,
  LinkedCluster,
  SellHistory,
} from "./types";

function asPoints(deduction: number): number {
  return deduction === 0 ? 0 : -deduction;
}

function clampDeduction(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(max, Math.round(value));
}

export function costBasisFactor(args: {
  costBasis: CostBasis;
  unrealizedPnlMultiple: number | null;
}): ConfidenceFactor {
  if (
    args.costBasis.status !== "estimated" ||
    args.unrealizedPnlMultiple === null ||
    !Number.isFinite(args.unrealizedPnlMultiple)
  ) {
    return {
      id: "costBasis",
      points: null,
      detail: "Cost basis unknown.",
    };
  }
  const multiple = args.unrealizedPnlMultiple;
  let deduction = 0;
  if (multiple > 1) {
    deduction =
      multiple >= 5 ? 10 : clampDeduction(((multiple - 1) / 4) * 10, 10);
  }
  return {
    id: "costBasis",
    points: asPoints(deduction),
    detail: `Unrealized PnL multiple is ${multiple.toFixed(2)}.`,
  };
}

export function sellHistoryFactor(history: SellHistory): ConfidenceFactor {
  if (
    history.status !== "ok" ||
    history.hasSold === null ||
    history.soldShareBps === null
  ) {
    return {
      id: "sellHistory",
      points: null,
      detail: "Sell history on this coin is unknown.",
    };
  }
  if (!history.hasSold) {
    return {
      id: "sellHistory",
      points: 0,
      detail: "No sells observed on this coin.",
    };
  }
  const share = Math.max(0, Math.min(10_000, history.soldShareBps));
  let deduction = 5;
  if (share >= 2500) {
    deduction =
      share >= 10_000
        ? 10
        : 5 + ((share - 2500) / 7500) * 5;
    deduction = clampDeduction(deduction, 10);
  }
  return {
    id: "sellHistory",
    points: asPoints(deduction),
    detail: `Sold ${Math.round(share / 100)}% of the observed bag on this coin.`,
  };
}

export function linkedClustersFactor(
  clusters: LinkedCluster[] | null,
): ConfidenceFactor {
  const strength = clusterStrength(clusters);
  if (strength === "unknown") {
    return {
      id: "linkedClusters",
      points: null,
      detail: "Linked-wallet cluster pass is unknown.",
    };
  }
  if (strength === "coordinated") {
    return {
      id: "linkedClusters",
      points: -10,
      detail: "Bundle or same-block buy cluster with evidence.",
    };
  }
  if (strength === "shared-funder") {
    return {
      id: "linkedClusters",
      points: -6,
      detail: "Shared-funder cluster with evidence.",
    };
  }
  return {
    id: "linkedClusters",
    points: 0,
    detail: "No linked-wallet cluster with evidence.",
  };
}

export function sellLikelihoodFactor(
  sellLikelihood: number | null,
): ConfidenceFactor {
  if (sellLikelihood === null || !Number.isFinite(sellLikelihood)) {
    return {
      id: "sellLikelihoodFactor",
      points: null,
      detail: "Sell likelihood is unknown.",
    };
  }
  const deduction = clampDeduction(sellLikelihood / 10, 10);
  return {
    id: "sellLikelihoodFactor",
    points: asPoints(deduction),
    detail: `Sell likelihood is ${Math.round(sellLikelihood)}.`,
  };
}
