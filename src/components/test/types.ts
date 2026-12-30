import type { PresetId } from "@/lib/contract";

export type TestPresetId = "simple" | "anti-sniper" | "steep" | "layered";

export type CurvePoint = {
  quoteSol: string;
  priceSol: string;
};

export type FeePoint = {
  seconds: number;
  feeBps: number;
};

export type PresetPreview = {
  id: TestPresetId;
  title: string;
  line: string;
  detail: string;
  feeSummary: string;
  startingFeeBps: number;
  endingFeeBps: number;
  feeDurationSeconds: number;
  feeMode: "fixed" | "linear" | "exponential";
  curveShape: string;
  curvePoints: CurvePoint[];
  feePoints: FeePoint[];
  startPriceSol: string;
  migrationPriceSol: string;
  priceMultiple: string;
  graduationSol: string;
  graduationLamports: string;
  supply: string;
  decimals: number;
  quotePreviewTokens: string;
  quotePreviewFeeLamports: string;
  sqrtStartPrice: string;
  curveLength: number;
  cliffFeeNumerator: string;
};

export type LiveConfig = {
  id: TestPresetId;
  address: string;
  source: "api" | "env" | "chain";
};

export type LivePool = {
  mint: string;
  pool: string;
  config: string;
  creator: string;
  name: string;
  symbol: string;
  priceSol: string;
  quoteReserveLamports: string;
  thresholdLamports: string;
  progress: number;
  feeBps: number;
  feeSecondsLeft: number | null;
  creatorFeesLamports: string;
  curvePoints: CurvePoint[];
  curveClosed: boolean;
  baseVault: string;
  quoteVault: string;
  activationPoint: string;
  currentPoint: string;
  analytical: boolean;
};

export type WalletBalances = {
  wallet: string;
  solLamports: string;
  tokenBaseUnits: string | null;
  tokenAccountExists: boolean;
};

export type QuoteView = {
  pool: string;
  config: string;
  swapBaseForQuote: boolean;
  amountIn: string;
  amountOut: string;
  minimumAmountOut: string;
  feeBps: number;
  feeLamports: string;
  priceImpactBps: number | null;
  currentPoint: string;
  expiresAt: string;
  preview: boolean;
};

export type PreparedView = {
  id: string;
  kind: "launch" | "buy" | "sell";
  wallet: string;
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  mint?: string;
  pool?: string;
  config?: string;
  source: "api";
};

export type Receipt = {
  id: string;
  time: string;
  action: string;
  sol: string;
  tokens: string;
  fee: string;
  status: "pending" | "confirmed" | "failed";
  signature: string;
};

export type RailId = "compare" | "deploy" | "trade" | "inspect";

export type TxPhase = "idle" | "review" | "approve" | "confirming" | "confirmed" | "error";

export function isTestPresetId(value: string): value is TestPresetId {
  return value === "simple" || value === "anti-sniper" || value === "steep" || value === "layered";
}

export function asPresetId(value: TestPresetId): PresetId {
  return value;
}
