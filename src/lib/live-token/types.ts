import type {
  Candle,
  LiveHolder,
  LiveTokenSnapshot,
  LoadLiveTokenResponse,
  PollLiveTokenResponse,
} from "./contract";

export type FreshnessStatus = "ok" | "unknown" | "stale";

export interface SectionFreshness {
  status: FreshnessStatus;
  /** Unix seconds of the last successful read for this section. */
  fetchedAtUnix: number | null;
  source?: string;
  reason?: string;
}

export interface LiveTokenFreshness {
  pool: SectionFreshness;
  candles: SectionFreshness;
  holders: SectionFreshness;
  metadata: SectionFreshness;
}

export interface LiveTokenLoadValue extends LoadLiveTokenResponse {
  freshness: LiveTokenFreshness;
}

export interface LiveTokenPollValue extends PollLiveTokenResponse {
  freshness: LiveTokenFreshness;
}

export interface CachedSection<T> {
  value: T;
  fetchedAtUnix: number;
  source: string;
}

export interface ResolvedLiveMarket {
  pastedAddress: string;
  mint: string;
  dbcPoolAddress?: string;
  dbcConfigAddress?: string;
  dammV2PoolAddress?: string;
  activePoolAddress: string;
  activeVenue: "dbc" | "damm-v2";
  migrated: boolean;
  creator?: string;
  baseVault?: string;
  quoteVault?: string;
  dammBaseVault?: string;
  dammQuoteVault?: string;
}

export type CandleLoad = {
  candles: Candle[];
  freshness: SectionFreshness;
};

export type HolderLoad = {
  holders: LiveHolder[];
  inventory: LiveHolder[];
  freshness: SectionFreshness;
  totalHolders?: number;
  imageUrl?: string;
};

export type { LiveTokenSnapshot };
