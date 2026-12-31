import type { EngineMeta, LiveHolder } from "@/lib/live-token/contract";
import type { TapeLoad, TapeTrade } from "@/lib/market-tape/types";
import type { ResolvedLiveMarket, SectionFreshness } from "@/lib/live-token/types";

export type WalletAnalyticsErrorCode =
  | "invalid-request"
  | "unknown-address"
  | "unknown-mint"
  | "no-pool"
  | "holders-unavailable";

export type WalletAnalyticsResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      error: { code: WalletAnalyticsErrorCode; message: string; field?: string };
    };

export type AnalyticsInputKind =
  | "mint"
  | "pair"
  | "dbc-pool"
  | "dbc-config"
  | "damm-v2-pool"
  | "pumpfun-curve";

export type TraceStatus = "complete" | "partial" | "unknown";

export interface WalletAnalyticsRequest {
  address?: string;
  mint?: string;
  wallets?: string[];
  tradeLimit?: number;
  largeSellSol?: string | number;
  hopLimit?: number;
}

export interface AnalyticsTrade {
  id: string;
  txHash: string;
  side: "buy" | "sell";
  timestampUnix: number;
  tokenAmount: string;
  quoteAmount: string;
  explanation: string;
}

export interface SolHop {
  hop: number;
  from: string;
  to: string;
  solAmount: string;
  txHash: string;
}

export interface BuybackEvidence {
  wallet: string;
  txHash: string;
  tokenAmount: string;
  quoteAmount: string;
}

export interface SolFlow {
  fromSellTx: string;
  hops: SolHop[];
  traceStatus: TraceStatus;
  recipientBoughtBack: boolean | null;
  linkedWalletBoughtBack: boolean | null;
  buybackEvidence: BuybackEvidence[];
}

export interface SuspectedLink {
  wallet: string;
  reason: string;
  evidence: string[];
}

export interface WalletAnalyticsRow {
  wallet: string;
  trades: AnalyticsTrade[];
  solFlows: SolFlow[];
  suspectedLinks: SuspectedLink[];
}

export interface WalletAnalyticsResponse {
  engine: EngineMeta;
  mint: string;
  inputKind: AnalyticsInputKind;
  poolAddress: string;
  heliusUsed: boolean;
  wallets: WalletAnalyticsRow[];
  partial?: boolean;
}

export interface SolTransfer {
  from: string;
  to: string;
  solAmount: string;
  txHash: string;
  timestampUnix: number;
}

export interface FundingFact {
  wallet: string;
  funder: string | null;
  txHash: string | null;
  solAmount: string | null;
  status: "known" | "unknown";
}

export interface AnalyticsMarket {
  inputAddress: string;
  inputKind: AnalyticsInputKind;
  mint: string;
  poolAddress: string;
  symbol: string;
  decimals: number;
  supplyAtoms: bigint;
  holders: LiveHolder[];
  holdersFreshness: SectionFreshness;
  tapeMarket: ResolvedLiveMarket;
}

export interface HistoryClient {
  heliusUsed: boolean;
  listTransfersAfter(
    wallet: string,
    afterUnix: number,
    limit: number,
  ): Promise<{ transfers: SolTransfer[]; status: TraceStatus }>;
  firstFunding(wallet: string): Promise<FundingFact>;
}

export interface WalletAnalyticsDeps {
  loadMarket?: (address: string) => Promise<WalletAnalyticsResult<AnalyticsMarket>>;
  loadTape?: (market: ResolvedLiveMarket) => Promise<TapeLoad>;
  history?: HistoryClient;
  nowUnix?: number;
}

export type { TapeTrade };
