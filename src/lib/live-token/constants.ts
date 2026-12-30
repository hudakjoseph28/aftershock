export const MAINNET_GENESIS_HASH =
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const DEFAULT_MAINNET_RPC_URL = "https://api.mainnet.solana.com";
export const FALLBACK_MAINNET_RPC_URL = "https://solana-rpc.publicnode.com";
export const RUGCHECK_REPORT_BASE = "https://api.rugcheck.xyz/v1/tokens";

export const DBC_PROGRAM_ID = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
export const DAMM_V1_PROGRAM_ID = "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB";
export const DAMM_V2_PROGRAM_ID = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
export const DBC_POOL_AUTHORITY = "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM";
export const DAMM_V2_POOL_AUTHORITY =
  "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC";
export const DLMM_PROGRAM_ID = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
export const STREAMFLOW_PROGRAM_ID =
  "strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m";
export const JUPITER_LOCK_PROGRAM_ID =
  "LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn";
export const METEORA_VAULT_PROGRAM_ID =
  "24Uqj9JCLxUeoC3hGfh5W3s9FM9uCHDS2SG3LYwBpyTi";
export const METEORA_ALPHA_VAULT_PROGRAM_ID =
  "vaU6kP7iNEGkbmPkLmZfGwiGxd4Mob24QQCie5R9kd2";
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const METADATA_PROGRAM_ID =
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const INCINERATOR = "1nc1nerator11111111111111111111111111111111";
export const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";

export const SAMPLE_LIVE_MINT = "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS";
export const SAMPLE_LIVE_POOL = "F7ZRywHp7sAEhRLrjXvuPwVDqwrugoMUAri4nukpSmdc";
export const SAMPLE_MIGRATED_MINT = "J5HCtfNxMMqijXYsRqWnxp9VDR1gKzG1p3qEBZm3BAGS";
export const SAMPLE_LIVE_MINTS = [SAMPLE_LIVE_MINT, SAMPLE_MIGRATED_MINT] as const;

export const DEFAULT_CANDLE_INTERVAL_SECONDS = 300;
export const DEFAULT_CANDLE_LIMIT = 1000;
export const MAX_CANDLE_LIMIT = 1000;
export const DEFAULT_POLL_INTERVAL_MS = 15_000;
export const MIN_POLL_INTERVAL_MS = 5_000;

export const POOL_CACHE_MS = 5_000;
export const CANDLE_CACHE_MS = 60_000;
export const HOLDER_CACHE_MS = 60_000;
export const METADATA_CACHE_MS = 300_000;
export const CORE_SNAPSHOT_CACHE_MS = 15_000;
export const ENRICHMENT_CACHE_MS = 60_000;
export const SAMPLE_CORE_CACHE_MS = 60_000;

export const GECKO_OHLCV_BASE =
  "https://api.geckoterminal.com/api/v2/networks/solana/pools";
export const DAMM_V2_API_BASE = "https://damm-v2.datapi.meteora.ag";

export const LIVE_TOKEN_DISCLAIMER =
  "Read-only mainnet snapshot. Fake money only. No wallet, no transactions, and no writes.";
