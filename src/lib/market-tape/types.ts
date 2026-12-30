import type { DecimalAmount, TradeSide } from "@/lib/live-token/contract";
import type { SectionFreshness } from "@/lib/live-token/types";

export interface TapeTrade {
  id: string;
  txHash: string;
  wallet: string;
  side: TradeSide;
  timestampUnix: number;
  blockNumber: number;
  txIndex: number | null;
  poolAddress: string;
  tokenAmount: DecimalAmount;
  quoteAmount: DecimalAmount;
  priceQuote: DecimalAmount;
  volumeUsd?: DecimalAmount;
}

export interface TapeLoad {
  trades: TapeTrade[];
  poolAddresses: string[];
  freshness: SectionFreshness;
}

export interface TradeEffectDefaults {
  lookbackSeconds: number;
  lookbackTradeFallback: number;
  followOnWindowSeconds: number;
  followOnFastSeconds: number;
  followOnMidSeconds: number;
  followOnSellFastSeconds: number;
  absorbHoldSeconds: number;
  cascadeWindowSeconds: number;
  dustUsd: number;
  dustSol: number;
  followOnFloorSol: number;
  source: "research-v5";
  researchFile: string;
}

export type TradeEffectLabel =
  | "triggered-cascade"
  | "absorbed-dip"
  | "sold-into-dip"
  | "sold-into-strength"
  | "follow-on-sell-volume"
  | "follow-on-buy-volume";

export interface FollowOnWindow {
  windowSeconds: number;
  complete: boolean;
  buyQuote: DecimalAmount;
  sellQuote: DecimalAmount;
  buyCount: number;
  sellCount: number;
  buyWallets: number;
  sellWallets: number;
  sameSecondOrderUnknown: boolean;
}

export interface TradeEffects {
  priceBefore: DecimalAmount;
  priceAfter: DecimalAmount;
  impactBps: number;
  lookbackSeconds: number;
  lookbackUsedTradeFallback: boolean;
  lookbackReturnBps: number | null;
  lookbackPriceable: boolean;
  followOn: FollowOnWindow;
  followOnFast: FollowOnWindow;
  followOnMid: FollowOnWindow;
  followOnSellFast: FollowOnWindow;
  absorbHoldComplete: boolean;
  labels: TradeEffectLabel[];
  primaryLabel: TradeEffectLabel | null;
  pending: boolean;
}
