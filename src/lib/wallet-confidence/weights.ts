/** Contract weights from Aftershock v6/v7. These are scoring rules, not market facts. */
export const WALLET_CONFIDENCE_WEIGHTS = {
  concentration: 20,
  unrealizedProfitVsLiquidity: 20,
  bundleInsiderLinks: 20,
  fundingSource: 15,
  recentSelling: 15,
  recyclingProceeds: 10,
  costBasis: 10,
  sellHistory: 10,
  linkedClusters: 10,
  sellLikelihoodFactor: 10,
} as const;

export type WalletConfidenceFactorId = keyof typeof WALLET_CONFIDENCE_WEIGHTS;

export const WALLET_CONFIDENCE_FACTOR_IDS: WalletConfidenceFactorId[] = [
  "concentration",
  "unrealizedProfitVsLiquidity",
  "bundleInsiderLinks",
  "fundingSource",
  "recentSelling",
  "recyclingProceeds",
  "costBasis",
  "sellHistory",
  "linkedClusters",
  "sellLikelihoodFactor",
];

export const DEFAULT_CONFIDENCE_WALLETS = 10;
export const MAX_CONFIDENCE_WALLETS = 25;
export const RECENT_SELL_WINDOW_SECONDS = 24 * 60 * 60;
export const LARGE_SELL_SOL = 1;

export const WALLET_CONFIDENCE_DISCLAIMER =
  "Read-only analysis. No wallet, no signing, no trading, no automated exits.";
