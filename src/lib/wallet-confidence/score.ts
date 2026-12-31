import {
  WALLET_CONFIDENCE_FACTOR_IDS,
  WALLET_CONFIDENCE_WEIGHTS,
  type WalletConfidenceFactorId,
} from "./weights";
import {
  costBasisFactor,
  linkedClustersFactor,
  sellHistoryFactor,
  sellLikelihoodFactor,
} from "@/lib/sell-likelihood/confidence-factors";
import type {
  CostBasis,
  LinkedCluster,
  SellHistory,
} from "@/lib/sell-likelihood/types";
import type { ExclusionKind } from "@/lib/live-token/contract";

export interface ConfidenceFactor {
  id: WalletConfidenceFactorId;
  points: number | null;
  detail: string;
}

export interface ScoredWallet {
  wallet: string;
  score: number | null;
  scoreStatus: "ok" | "insufficient-data" | "excluded";
  label?: string | null;
  exclusionKind?: ExclusionKind | null;
  excludedFromSellImpact?: boolean;
  factors: ConfidenceFactor[];
  costBasis?: CostBasis;
  unrealizedPnlMultiple?: number | null;
  sellHistory?: SellHistory;
  fundingSource?: import("@/lib/sell-likelihood/types").FundingSource;
  linkedClusters?: LinkedCluster[];
  sellLikelihood?: number | null;
  sellLikelihoodReasons?: string[];
}

export interface ConcentrationInput {
  status: "known" | "unknown" | "pool-inventory";
  supplyShareBps?: number;
}

export interface UnrealizedInput {
  status: "known" | "unknown";
  paperProfitQuote?: number;
  quoteReserve?: number;
}

export interface BundleInput {
  status: "known" | "unknown";
  inCluster?: boolean;
  linkedToClusterWallet?: boolean;
  evidence?: string;
}

export interface FundingInput {
  status: "known" | "unknown";
  kind?: "mixer" | "fresh-hop" | "creator" | "top-holder" | "other";
  source?: string;
}

export interface RecentSellingInput {
  status: "known" | "unknown";
  soldShareOfBag?: number;
}

export interface RecyclingInput {
  status: "known" | "unknown";
  linkedWalletBoughtBack?: boolean;
  recipientBoughtBack?: boolean;
}

export interface WalletFactorInputs {
  wallet: string;
  concentration: ConcentrationInput;
  unrealizedProfitVsLiquidity: UnrealizedInput;
  bundleInsiderLinks: BundleInput;
  fundingSource: FundingInput;
  recentSelling: RecentSellingInput;
  recyclingProceeds: RecyclingInput;
  costBasis?: {
    costBasis: CostBasis;
    unrealizedPnlMultiple: number | null;
  };
  sellHistory?: SellHistory;
  linkedClusters?: LinkedCluster[] | null;
  sellLikelihood?: number | null;
}

function clampDeduction(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(max, Math.round(value));
}

function asPoints(deduction: number): number {
  return deduction === 0 ? 0 : -deduction;
}

function linearDeduction(
  ratio: number,
  zeroBelow: number,
  fullAt: number,
  max: number,
): number {
  if (!Number.isFinite(ratio) || ratio < zeroBelow) return 0;
  if (ratio >= fullAt) return max;
  return clampDeduction((ratio / fullAt) * max, max);
}

function pct(value: number): string {
  return `${(Math.round(value * 10) / 10).toFixed(1)}%`;
}

export function concentrationFactor(input: ConcentrationInput): ConfidenceFactor {
  if (input.status === "unknown") {
    return {
      id: "concentration",
      points: null,
      detail: "Sellable bag share of supply is unknown.",
    };
  }
  if (input.status === "pool-inventory") {
    return {
      id: "concentration",
      points: 0,
      detail: "Pool inventory is not scored as a trader bag.",
    };
  }
  const sharePct = (input.supplyShareBps ?? 0) / 100;
  const deduction = linearDeduction(
    sharePct / 100,
    0.01,
    0.1,
    WALLET_CONFIDENCE_WEIGHTS.concentration,
  );
  return {
    id: "concentration",
    points: asPoints(deduction),
    detail: `Sellable bag is ${pct(sharePct)} of supply.`,
  };
}

export function unrealizedFactor(input: UnrealizedInput): ConfidenceFactor {
  if (
    input.status === "unknown" ||
    input.paperProfitQuote === undefined ||
    input.quoteReserve === undefined ||
    !(input.quoteReserve > 0)
  ) {
    return {
      id: "unrealizedProfitVsLiquidity",
      points: null,
      detail:
        input.quoteReserve !== undefined && !(input.quoteReserve > 0)
          ? "Pool quote reserve is unknown."
          : "Cost basis unknown.",
    };
  }
  const profit = Math.max(0, input.paperProfitQuote);
  const ratio = profit / input.quoteReserve;
  const deduction = linearDeduction(
    ratio,
    0.05,
    0.5,
    WALLET_CONFIDENCE_WEIGHTS.unrealizedProfitVsLiquidity,
  );
  return {
    id: "unrealizedProfitVsLiquidity",
    points: asPoints(deduction),
    detail: `Paper profit is ${pct(ratio * 100)} of pool quote reserve.`,
  };
}

export function bundleFactor(input: BundleInput): ConfidenceFactor {
  if (input.status === "unknown") {
    return {
      id: "bundleInsiderLinks",
      points: null,
      detail: input.evidence ?? "Bundle pass has not completed.",
    };
  }
  if (input.inCluster) {
    return {
      id: "bundleInsiderLinks",
      points: -WALLET_CONFIDENCE_WEIGHTS.bundleInsiderLinks,
      detail:
        input.evidence ??
        "Wallet is in a suspected bundle or insider cluster with evidence.",
    };
  }
  if (input.linkedToClusterWallet) {
    return {
      id: "bundleInsiderLinks",
      points: -10,
      detail:
        input.evidence ??
        "Wallet is linked to one suspected bundle or insider wallet.",
    };
  }
  return {
    id: "bundleInsiderLinks",
    points: 0,
    detail: "No suspected bundle or insider link with evidence.",
  };
}

export function fundingFactor(input: FundingInput): ConfidenceFactor {
  if (input.status === "unknown" || !input.kind) {
    return {
      id: "fundingSource",
      points: null,
      detail: "Funding source unknown.",
    };
  }
  if (input.kind === "mixer") {
    return {
      id: "fundingSource",
      points: -15,
      detail: `First SOL came from a known mixer${input.source ? ` (${input.source})` : ""}.`,
    };
  }
  if (input.kind === "fresh-hop") {
    return {
      id: "fundingSource",
      points: -15,
      detail: `First SOL came from a fresh hop wallet funded only to buy this token${input.source ? ` (${input.source})` : ""}.`,
    };
  }
  if (input.kind === "creator") {
    return {
      id: "fundingSource",
      points: -15,
      detail: "First SOL came from the creator.",
    };
  }
  if (input.kind === "top-holder") {
    return {
      id: "fundingSource",
      points: -8,
      detail: "First SOL came from another top holder.",
    };
  }
  return {
    id: "fundingSource",
    points: 0,
    detail: input.source
      ? `First SOL came from ${input.source}.`
      : "First SOL source is not a mixer, creator, hop wallet, or top holder.",
  };
}

export function recentSellingFactor(input: RecentSellingInput): ConfidenceFactor {
  if (input.status === "unknown" || input.soldShareOfBag === undefined) {
    return {
      id: "recentSelling",
      points: null,
      detail: "Recent selling share of the observed bag is unknown.",
    };
  }
  const share = Math.max(0, input.soldShareOfBag);
  if (share <= 0) {
    return {
      id: "recentSelling",
      points: 0,
      detail: "No sells in the last 24h.",
    };
  }
  const deduction = linearDeduction(
    share,
    Number.EPSILON,
    0.5,
    WALLET_CONFIDENCE_WEIGHTS.recentSelling,
  );
  return {
    id: "recentSelling",
    points: asPoints(deduction),
    detail: `Sold ${Math.round(share * 100)}% of the observed bag in the last 24h.`,
  };
}

export function recyclingFactor(input: RecyclingInput): ConfidenceFactor {
  if (input.status === "unknown") {
    return {
      id: "recyclingProceeds",
      points: null,
      detail: "SOL flow trace unknown.",
    };
  }
  if (input.linkedWalletBoughtBack) {
    return {
      id: "recyclingProceeds",
      points: -10,
      detail: "Linked wallet bought the same token after the sell.",
    };
  }
  if (input.recipientBoughtBack) {
    return {
      id: "recyclingProceeds",
      points: -5,
      detail: "SOL recipient bought the same token after the sell.",
    };
  }
  return {
    id: "recyclingProceeds",
    points: 0,
    detail: "No recycled buyback observed after a large sell.",
  };
}

export function scoreWallet(inputs: WalletFactorInputs): ScoredWallet {
  const factors: ConfidenceFactor[] = [
    concentrationFactor(inputs.concentration),
    unrealizedFactor(inputs.unrealizedProfitVsLiquidity),
    bundleFactor(inputs.bundleInsiderLinks),
    fundingFactor(inputs.fundingSource),
    recentSellingFactor(inputs.recentSelling),
    recyclingFactor(inputs.recyclingProceeds),
    costBasisFactor(
      inputs.costBasis ?? {
        costBasis: {
          status: "unknown",
          quotePerToken: null,
          quoteAsset: "SOL",
          method: null,
        },
        unrealizedPnlMultiple: null,
      },
    ),
    sellHistoryFactor(
      inputs.sellHistory ?? {
        status: "unknown",
        hasSold: null,
        soldShareBps: null,
        soldAmount: null,
        sellCount: null,
      },
    ),
    linkedClustersFactor(
      inputs.linkedClusters === undefined ? null : inputs.linkedClusters,
    ),
    sellLikelihoodFactor(
      inputs.sellLikelihood === undefined ? null : inputs.sellLikelihood,
    ),
  ];
  const byId = new Map(factors.map((factor) => [factor.id, factor]));
  const ordered = WALLET_CONFIDENCE_FACTOR_IDS.map(
    (id) => byId.get(id)!,
  );
  const unknownCount = ordered.filter((factor) => factor.points === null).length;
  if (unknownCount >= 3) {
    return {
      wallet: inputs.wallet,
      score: null,
      scoreStatus: "insufficient-data",
      factors: ordered,
    };
  }
  let score = 100;
  for (const factor of ordered) {
    if (factor.points !== null) {
      score += factor.points;
    }
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  return {
    wallet: inputs.wallet,
    score,
    scoreStatus: "ok",
    factors: ordered,
  };
}
