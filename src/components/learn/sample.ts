import type { Coin, HistoryItem } from "@/lib/contract";

/** Labeled sample lesson data. Never present these values as chain data. */
export const SAMPLE_WALLET = "Samp1e1111111111111111111111111111111111111";
export const SAMPLE_ALEX = "A1ex111111111111111111111111111111111111111";
export const SAMPLE_SAM = "Sam1111111111111111111111111111111111111111";
export const SAMPLE_MINT = "MintSamp1e111111111111111111111111111111111";
export const SAMPLE_POOL = "Poo1Samp1e111111111111111111111111111111111";

export const SAMPLE_COIN: Coin = {
  id: "sample-coin",
  mint: SAMPLE_MINT,
  pool: SAMPLE_POOL,
  config: "CfgSamp1e1111111111111111111111111111111111",
  creator: SAMPLE_WALLET,
  name: "Sample Coin",
  symbol: "SAMP",
  description: "Sample coin. Not launched.",
  artworkPreset: "01",
  presetId: "simple",
  launchSignature: "SampleLaunch1111111111111111111111111111111111111111111111111111",
  status: "confirmed",
  createdAt: "2026-12-30T12:00:00.000Z",
};

export const SAMPLE_HISTORY: HistoryItem[] = [
  {
    id: "sample-fund",
    wallet: SAMPLE_WALLET,
    kind: "fund",
    coinId: null,
    mint: null,
    signature: "SampleFund11111111111111111111111111111111111111111111111111111",
    status: "confirmed",
    createdAt: "2026-12-30T12:01:00.000Z",
  },
  {
    id: "sample-launch",
    wallet: SAMPLE_WALLET,
    kind: "launch",
    coinId: SAMPLE_COIN.id,
    mint: SAMPLE_MINT,
    signature: SAMPLE_COIN.launchSignature ?? "",
    status: "confirmed",
    createdAt: "2026-12-30T12:02:00.000Z",
  },
  {
    id: "sample-buy",
    wallet: SAMPLE_WALLET,
    kind: "buy",
    coinId: SAMPLE_COIN.id,
    mint: SAMPLE_MINT,
    signature: "SampleBuy111111111111111111111111111111111111111111111111111111",
    status: "confirmed",
    createdAt: "2026-12-30T12:03:00.000Z",
  },
];

export const SAMPLE_BALANCES = {
  solLamports: "100000000",
  tokenBaseUnits: "0",
  alexTokens: "0",
  samTokens: "0",
  quoteReserveLamports: "0",
  priceSol: "0",
  creatorFeesLamports: "0",
};
