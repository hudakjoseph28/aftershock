export const WHAT_IF_CONTRACT_VERSION = "1.1.0";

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
}

export interface WhatIfSeller {
  wallet: string;
  bag: string;
  soldAmount: string;
  soldShareOfSupplyBps: number;
}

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

export interface WhatIfValue {
  engine: WhatIfEngineMeta;
  mint: string;
  inputKind: WhatIfInputKind;
  poolAddress: string;
  quoteMethod: WhatIfQuoteMethod;
  preset: WhatIfPreset | null;
  shareSoldBps: number;
  sellers: WhatIfSeller[];
  before: WhatIfMarketSide;
  after: WhatIfMarketSide;
  percentMoveBps: number;
  solOut: string | null;
  quoteOut: string;
  quoteAsset: string;
  candles: WhatIfCandle[];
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
