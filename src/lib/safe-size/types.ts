export const SAFE_SIZE_CONTRACT_VERSION = "1.2.0";

export const SAFE_SIZE_DISCLAIMER =
  "Read-only analysis. No wallet, no signing, no trading, no automated exits.";

export type SafeSizeQuoteMethod =
  | "dbc"
  | "damm-v2"
  | "aggregator"
  | "constant-product";

export type SafeSizeInputKind =
  | "mint"
  | "pair"
  | "dbc-pool"
  | "dbc-config"
  | "damm-v2-pool"
  | "pumpfun-curve";

export type SafeSizeErrorCode =
  | "invalid-request"
  | "unknown-address"
  | "unknown-mint"
  | "no-pool"
  | "quote-failure"
  | "holders-unavailable";

export type SafeSizeLimitingScenario = "now" | "after-top-5-twap";

export interface SafeSizeEngineMeta {
  contractVersion: string;
  quoteKind: SafeSizeQuoteMethod;
  disclaimer: string;
  fakeMoney: true;
  wallet: false;
  transactions: false;
  solUsd?: string;
}

export interface SafeSizeRequest {
  address?: string;
  maxExitSlippageBps?: number;
  durationMinutes?: number;
  chunkCount?: number;
  absorbOrganicBuys?: boolean;
  curvePoints?: number;
  poolAddress?: string;
}

export interface SafeSizeExitNow {
  buySol: string;
  tokensOut: string;
  exitSlippageBps: number;
  exitQuoteOut: string;
}

export interface SafeSizeExitAfterTwap extends SafeSizeExitNow {
  durationMinutes: number;
  chunkCount: number;
  absorbOrganicBuys: boolean;
  sellers: string[];
}

export interface SafeSizeCurvePoint {
  buySol: string;
  exitSlippageNowBps: number;
  exitSlippageAfterTop5TwapBps: number;
}

export interface SafeSizeValue {
  engine: SafeSizeEngineMeta;
  mint: string;
  inputKind: SafeSizeInputKind;
  poolAddress: string;
  quoteMethod: SafeSizeQuoteMethod;
  maxExitSlippageBps: number;
  maxBuySol: string;
  limitingScenario: SafeSizeLimitingScenario;
  now: SafeSizeExitNow;
  afterTop5Twap: SafeSizeExitAfterTwap;
  curve: SafeSizeCurvePoint[];
  excluded?: import("@/lib/live-token/contract").ExcludedHolder[];
}

export interface SafeSizeError {
  code: SafeSizeErrorCode;
  message: string;
  field?: string;
}

export type SafeSizeResult =
  | { ok: true; value: SafeSizeValue }
  | { ok: false; error: SafeSizeError };

export interface ParsedSafeSizeRequest {
  address: string;
  maxExitSlippageBps: number;
  durationMinutes: number;
  chunkCount: number;
  absorbOrganicBuys: boolean;
  curvePoints: number;
  poolAddress?: string;
}
