export type CostBasisStatus = "estimated" | "unknown";
export type SellHistoryStatus = "ok" | "unknown";
export type FundingSourceStatus = "known" | "unknown";
export type FundingSourceKind =
  | "creator"
  | "top-holder"
  | "cex"
  | "mixer"
  | "fresh-hop"
  | "other"
  | "unknown";
export type LinkedClusterKind = "shared-funder" | "same-block-buys" | "bundle";

export interface CostBasis {
  status: CostBasisStatus;
  quotePerToken: string | null;
  quoteAsset: string;
  method: "average-observed-buys" | null;
}

export interface SellHistory {
  status: SellHistoryStatus;
  hasSold: boolean | null;
  soldShareBps: number | null;
  soldAmount: string | null;
  sellCount: number | null;
}

export interface FundingSource {
  status: FundingSourceStatus;
  address: string | null;
  kind: FundingSourceKind;
  label: string | null;
}

export interface LinkedCluster {
  id: string;
  kind: LinkedClusterKind;
  wallets: string[];
  evidence: string[];
}

export interface SellLikelihoodFields {
  costBasis: CostBasis;
  unrealizedPnlMultiple: number | null;
  sellHistory: SellHistory;
  fundingSource: FundingSource;
  linkedClusters: LinkedCluster[];
  sellLikelihood: number | null;
  sellLikelihoodReasons: string[];
}

export interface HolderSignalInput {
  wallet: string;
  amount: string | null;
  supplyShareBps: number | null;
}

export const UNKNOWN_COST_BASIS = (quoteAsset: string): CostBasis => ({
  status: "unknown",
  quotePerToken: null,
  quoteAsset,
  method: null,
});

export const UNKNOWN_SELL_HISTORY: SellHistory = {
  status: "unknown",
  hasSold: null,
  soldShareBps: null,
  soldAmount: null,
  sellCount: null,
};

export const UNKNOWN_FUNDING_SOURCE: FundingSource = {
  status: "unknown",
  address: null,
  kind: "unknown",
  label: null,
};
