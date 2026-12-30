/**
 * Trade-effect defaults from research-v5/04-trade-effects.md.
 * Earlier draft defaults (60s windows, 50 bps strength/dip) were replaced.
 */
export const TRADE_EFFECT_RESEARCH_FILE =
  "/cursor/stores/bc-45977825-b431-549b-85a5-c0c4b3d1b593/research-v5/04-trade-effects.md";

export const DEFAULT_LOOKBACK_SECONDS = 30;
export const DEFAULT_LOOKBACK_TRADE_FALLBACK = 8;
export const DEFAULT_LOOKBACK_THIN_TRADES = 3;
export const DEFAULT_STRENGTH_RETURN_BPS = 800;
export const DEFAULT_STRENGTH_NEAR_EXTREME_RETURN_BPS = 500;
export const DEFAULT_DIP_RETURN_BPS = -800;
export const DEFAULT_DIP_NEAR_EXTREME_RETURN_BPS = -500;
export const DEFAULT_NEAR_EXTREME_BPS = 300;

export const DEFAULT_FOLLOW_ON_WINDOW_SECONDS = 30;
export const DEFAULT_FOLLOW_ON_FAST_SECONDS = 3;
export const DEFAULT_FOLLOW_ON_MID_SECONDS = 8;
export const DEFAULT_FOLLOW_ON_SELL_FAST_SECONDS = 10;
export const DEFAULT_FOLLOW_ON_MIN_WALLETS = 2;
export const DEFAULT_FOLLOW_ON_BASELINE_MULTIPLE = 2;
export const DEFAULT_FOLLOW_ON_SIZE_MULTIPLE = 0.5;
export const DEFAULT_FOLLOW_ON_FLOOR_SOL = 0.5;
export const DEFAULT_DUST_USD = 20;
export const DEFAULT_DUST_SOL = 0.05;
export const DEFAULT_THIN_BASELINE_TRADES = 3;

export const DEFAULT_ABSORB_HOLD_SECONDS = 15;
export const DEFAULT_ABSORB_SIZE_OF_LOOKBACK_SELLS = 0.5;
export const DEFAULT_ABSORB_THIN_SUPPLY_BPS = 20;
export const DEFAULT_ABSORB_NEW_LOW_BPS = 200;
export const DEFAULT_ABSORB_RECOVERY_FRACTION = 0.5;

export const DEFAULT_CASCADE_WINDOW_SECONDS = 30;
export const DEFAULT_CASCADE_FAST_SECONDS = 10;
export const DEFAULT_CASCADE_IMPACT_BPS = -300;
export const DEFAULT_CASCADE_SUPPLY_BPS = 50;
export const DEFAULT_CASCADE_SIZE_SOL = 1;
export const DEFAULT_CASCADE_MIN_WALLETS = 3;
export const DEFAULT_CASCADE_FOLLOW_FLOOR_SOL = 1;
export const DEFAULT_CASCADE_DROP_FROM_POST_BPS = 500;
export const DEFAULT_CASCADE_DROP_FROM_PRE_BPS = 800;
export const DEFAULT_CASCADE_MAX_WALLET_SHARE = 0.7;
export const DEFAULT_CASCADE_ACCEL_MIN_SELLS = 6;

export const DEFAULT_TRADE_LIMIT_PER_WALLET = 50;
export const MAX_TRADE_LIMIT_PER_WALLET = 100;
export const MAX_WATCH_WALLETS = 25;
export const DEFAULT_TOP_HOLDER_LIMIT = 10;
export const MAX_TOP_HOLDER_LIMIT = 20;
export const DEFAULT_ANALYTICS_WALLET_LIMIT = 50;
export const MAX_ANALYTICS_WALLET_LIMIT = 100;
export const MAX_TAPE_POOLS = 3;
export const GECKO_TRADE_LIMIT = 300;
export const TRADE_CACHE_MS = 20_000;
export const MIN_POLL_INTERVAL_MS = 5_000;

export const GECKO_POOL_TRADES_BASE =
  "https://api.geckoterminal.com/api/v2/networks/solana/pools";
export const GECKO_TOKEN_POOLS_BASE =
  "https://api.geckoterminal.com/api/v2/networks/solana/tokens";

export const WALLET_WATCH_DISCLAIMER =
  "Read-only mainnet wallet watch. Fake money only. No wallet, no transactions, and no writes.";
