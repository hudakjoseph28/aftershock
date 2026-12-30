/**
 * Shared Drydock types. Foundation owns this file. Other owners import it and do not edit it.
 * Amounts that must stay exact are decimal strings of integer base units.
 */

export const DEVNET_CLUSTER = "devnet" as const;
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const DEVNET_RPC_URL = "https://api.devnet.solana.com";
export const DBC_PROGRAM_ID = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
export const GRANT_LAMPORTS = "100000000";
export const TOKEN_DECIMALS = 6;
export const TOKEN_SUPPLY = "1000000000";

export type Cluster = typeof DEVNET_CLUSTER;

/** Learn lesson presets. Test-a-launch may add more ids; keep shipped ids stable. */
export type LearnPresetId = "simple" | "anti-sniper";
export type PresetId = LearnPresetId | (string & {});

export type WalletSession = {
  wallet: string;
  issuedAt: string;
  expiresAt: string;
};

export type CoinStatus = "pending" | "confirmed" | "failed" | "missing";

export type Coin = {
  id: string;
  mint: string;
  pool: string;
  config: string;
  creator: string;
  name: string;
  symbol: string;
  description: string;
  artworkPreset: string;
  presetId: PresetId;
  launchSignature: string | null;
  status: CoinStatus;
  createdAt: string;
};

export type TransactionKind =
  | "fund"
  | "launch"
  | "buy"
  | "sell"
  | "transfer"
  | "claim-fees"
  | "create-config";

export type PreparedTransaction = {
  id: string;
  kind: TransactionKind;
  wallet: string;
  feePayer: string;
  /** Base64-encoded legacy transaction. The browser signs; the server broadcasts to devnet. */
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  expiresAt: string;
  preview: PreparedTransactionPreview;
};

export type PreparedTransactionPreview = {
  title: string;
  summary: string;
  estimatedFeeLamports?: string;
  amountIn?: string;
  amountOut?: string;
  minimumAmountOut?: string;
};

export type Quote = {
  pool: string;
  config: string;
  swapBaseForQuote: boolean;
  amountIn: string;
  amountOut: string;
  minimumAmountOut: string;
  feeBps: number;
  priceImpactBps: number | null;
  currentPoint: string;
  expiresAt: string;
};

export type HistoryStatus = "pending" | "confirmed" | "failed" | "expired";

export type HistoryItem = {
  id: string;
  wallet: string;
  kind: TransactionKind;
  coinId: string | null;
  mint: string | null;
  signature: string;
  status: HistoryStatus;
  createdAt: string;
};

export type TreasuryStatus = {
  address: string;
  balanceLamports: string;
  balanceSol: string;
  cluster: Cluster;
};

export type HealthStatus = {
  ok: boolean;
  cluster: Cluster;
  genesisHash: string | null;
  treasury: TreasuryStatus | null;
  configsPresent: boolean;
  faucetAvailable: boolean;
};
