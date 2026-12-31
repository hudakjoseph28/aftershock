export const WHAT_IF_CONTRACT_VERSION = "1.2.0";

export const WHAT_IF_DISCLAIMER =
  "Read-only analysis. No wallet, no signing, no trading, no automated exits.";

export type WhatIfQuoteMethod =
  | "dbc"
  | "damm-v2"
  | "aggregator"
  | "constant-product";

export type WhatIfInputKind =
  | "mint"
  | "pair"
  | "dbc-pool"
  | "dbc-config"
  | "damm-v2-pool"
  | "pumpfun-curve";

export type WhatIfPreset = "top-5-holders" | "top-10-holders" | "supply-share";

export type WhatIfMode = "instant" | "twap" | "partial";

export type WhatIfErrorCode =
  | "invalid-request"
  | "unknown-address"
  | "unknown-mint"
  | "no-pool"
  | "quote-failure"
  | "holders-unavailable";

export interface WhatIfEngineMeta {
  contractVersion: string;
  quoteKind: WhatIfQuoteMethod | "live";
  disclaimer: string;
  fakeMoney: true;
  wallet: false;
  transactions: false;
  solUsd?: string;
}

export interface WhatIfRequest {
  address?: string;
  wallets?: string[];
  preset?: WhatIfPreset | string;
  shareSoldBps?: number;
  candleCount?: number;
  poolAddress?: string;
  mode?: WhatIfMode | string;
  durationMinutes?: number;
  chunkCount?: number;
  absorbOrganicBuys?: boolean;
  organicBuyLookbackSeconds?: number;
  partialShareBps?: number;
}

export interface WhatIfSeller {
  wallet: string;
  bag: string;
  soldAmount: string;
  soldShareOfSupplyBps: number;
  label?: string | null;
  exclusionKind?: import("@/lib/live-token/contract").ExclusionKind | null;
  excludedFromSellImpact?: boolean;
}

export type WhatIfExcluded = import("@/lib/live-token/contract").ExcludedHolder;

export interface WhatIfMarketSide {
  priceQuote: string;
  marketCapQuote: string;
  marketCapUsd: string | null;
}

export interface WhatIfCandle {
  t: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volumeQuote: string;
  source: "projected";
}

export interface WhatIfChunk {
  index: number;
  t: number;
  soldAmount: string;
  quoteOut: string;
  organicBuyQuote: string;
  priceAfter: string;
}

export interface OrganicBuyAbsorption {
  status: "estimated" | "unknown";
  lookbackSeconds: number;
  buyQuotePerMinute: string;
  quoteAsset: string;
}

export interface WhatIfCandlePaths {
  instant: WhatIfCandle[];
  twap: WhatIfCandle[];
  partial: WhatIfCandle[];
}

export interface WhatIfValue {
  engine: WhatIfEngineMeta;
  mint: string;
  inputKind: WhatIfInputKind;
  poolAddress: string;
  quoteMethod: WhatIfQuoteMethod;
  preset: WhatIfPreset | null;
  shareSoldBps: number;
  sellers: WhatIfSeller[];
  excluded?: WhatIfExcluded[];
  before: WhatIfMarketSide;
  after: WhatIfMarketSide;
  percentMoveBps: number;
  solOut: string | null;
  quoteOut: string;
  quoteAsset: string;
  candles: WhatIfCandle[];
  mode?: WhatIfMode;
  durationMinutes?: number;
  chunkCount?: number;
  absorbOrganicBuys?: boolean;
  partialShareBps?: number;
  chunks?: WhatIfChunk[];
  organicBuyAbsorption?: OrganicBuyAbsorption;
  candlePaths?: WhatIfCandlePaths;
}

export interface WhatIfError {
  code: WhatIfErrorCode;
  message: string;
  field?: string;
}

export type WhatIfResult =
  | { ok: true; value: WhatIfValue }
  | { ok: false; error: WhatIfError };

export interface ResolvedPool {
  poolAddress: string;
  dex: string;
  quoteMint: string;
  quoteSymbol: string;
  liquidityUsd: number;
  priceNative?: string;
  baseReserveUi?: string;
  quoteReserveUi?: string;
  baseMint: string;
}

export interface ResolvedWhatIfMarket {
  inputAddress: string;
  inputKind: WhatIfInputKind;
  mint: string;
  name?: string;
  symbol?: string;
  decimals: number;
  supplyAtoms: bigint;
  primaryPool: ResolvedPool;
  pools: ResolvedPool[];
  sources: string[];
  meteoraVenue?: "dbc" | "damm-v2";
  liveMarket?: import("@/lib/live-token/types").ResolvedLiveMarket;
}
