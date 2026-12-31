import { atomsToUi, supplyShareBps, trimDecimal } from "@/lib/live-token/amounts";
import { USDC_MINT, WRAPPED_SOL_MINT } from "@/lib/live-token/constants";

export const SELL_ALERT_DISCLAIMER =
  "Alerts only. No wallet, no signing, no trading, no automated exits.";

export interface ParsedTokenBalance {
  accountIndex?: number;
  mint?: string | { toBase58?: () => string };
  owner?: string | { toBase58?: () => string };
  uiTokenAmount?: { amount?: string; decimals?: number; uiAmountString?: string | null };
}

export interface ParsedSellTx {
  blockTime?: number | null;
  meta?: {
    err?: unknown;
    fee?: number;
    preBalances?: number[];
    postBalances?: number[];
    preTokenBalances?: ParsedTokenBalance[];
    postTokenBalances?: ParsedTokenBalance[];
    loadedAddresses?: {
      writable?: Array<string | { toBase58?: () => string }>;
      readonly?: Array<string | { toBase58?: () => string }>;
    };
  } | null;
  transaction?: {
    message?: {
      accountKeys?: Array<string | { pubkey?: string | { toBase58?: () => string } }>;
    };
  };
}

export interface DetectedSell {
  wallet: string;
  txHash: string;
  tradeId: string;
  timestampUnix: number;
  tokenAmount: string;
  tokenAtoms: bigint;
  quoteAmount: string;
  quoteAsset: "SOL" | "USDC";
  priceQuote: string;
  supplyShareBps: number;
}

function pubkeyText(value: unknown): string {
  if (!value) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "object" && value && "toBase58" in value) {
    const toBase58 = (value as { toBase58?: () => string }).toBase58;
    if (typeof toBase58 === "function") {
      return toBase58.call(value);
    }
  }
  return String(value);
}

function accountKeys(tx: ParsedSellTx): string[] {
  const keys = (tx.transaction?.message?.accountKeys ?? []).map((key) =>
    typeof key === "string" ? key : pubkeyText(key.pubkey),
  );
  const loaded = tx.meta?.loadedAddresses;
  return [
    ...keys,
    ...(loaded?.writable ?? []).map((key) => pubkeyText(key)),
    ...(loaded?.readonly ?? []).map((key) => pubkeyText(key)),
  ];
}

function tokenAtoms(
  rows: ParsedTokenBalance[] | undefined,
  owner: string,
  mint: string,
): { amount: bigint; decimals: number } {
  let amount = BigInt(0);
  let decimals = 0;
  for (const row of rows ?? []) {
    if (pubkeyText(row.owner) !== owner || pubkeyText(row.mint) !== mint) {
      continue;
    }
    amount += BigInt(row.uiTokenAmount?.amount ?? "0");
    decimals = row.uiTokenAmount?.decimals ?? decimals;
  }
  return { amount, decimals };
}

function nativeLamports(tx: ParsedSellTx, address: string): { pre: bigint; post: bigint } {
  const keys = accountKeys(tx);
  const index = keys.indexOf(address);
  if (index < 0) {
    return { pre: BigInt(0), post: BigInt(0) };
  }
  return {
    pre: BigInt(tx.meta?.preBalances?.[index] ?? 0),
    post: BigInt(tx.meta?.postBalances?.[index] ?? 0),
  };
}

function uiFromAtoms(atoms: bigint, decimals: number): string {
  return atomsToUi(atoms, decimals);
}

function priceFromAmounts(quoteAmount: string, tokenAmount: string): string {
  const quote = Number(quoteAmount);
  const token = Number(tokenAmount);
  if (!(quote > 0) || !(token > 0)) {
    return "0";
  }
  return trimDecimal((quote / token).toFixed(18));
}

export function sellFromParsedTx(
  tx: ParsedSellTx | null | undefined,
  input: {
    wallet: string;
    mint: string;
    txHash: string;
    supplyAtoms: bigint;
    fallbackTime?: number;
  },
): DetectedSell | null {
  if (!tx?.meta || tx.meta.err) {
    return null;
  }
  const pre = tokenAtoms(tx.meta.preTokenBalances, input.wallet, input.mint);
  const post = tokenAtoms(tx.meta.postTokenBalances, input.wallet, input.mint);
  const decimals = post.decimals || pre.decimals;
  if (post.amount >= pre.amount) {
    return null;
  }
  const soldAtoms = pre.amount - post.amount;
  if (soldAtoms <= BigInt(0)) {
    return null;
  }

  const wsolPre = tokenAtoms(tx.meta.preTokenBalances, input.wallet, WRAPPED_SOL_MINT);
  const wsolPost = tokenAtoms(tx.meta.postTokenBalances, input.wallet, WRAPPED_SOL_MINT);
  const usdcPre = tokenAtoms(tx.meta.preTokenBalances, input.wallet, USDC_MINT);
  const usdcPost = tokenAtoms(tx.meta.postTokenBalances, input.wallet, USDC_MINT);
  const native = nativeLamports(tx, input.wallet);
  const keys = accountKeys(tx);
  const feePayer = keys[0] === input.wallet;
  const fee = BigInt(tx.meta.fee ?? 0);
  let nativeDelta = native.post - native.pre;
  if (feePayer) {
    nativeDelta += fee;
  }
  const wsolDelta = wsolPost.amount - wsolPre.amount;
  const usdcDelta = usdcPost.amount - usdcPre.amount;
  const solAtoms = (nativeDelta > BigInt(0) ? nativeDelta : BigInt(0)) + (wsolDelta > BigInt(0) ? wsolDelta : BigInt(0));

  let quoteAsset: "SOL" | "USDC" = "SOL";
  let quoteAtoms = solAtoms;
  let quoteDecimals = 9;
  if (solAtoms <= BigInt(0) && usdcDelta > BigInt(0)) {
    quoteAsset = "USDC";
    quoteAtoms = usdcDelta;
    quoteDecimals = usdcPost.decimals || usdcPre.decimals || 6;
  }
  if (quoteAtoms <= BigInt(0)) {
    return null;
  }

  const timestampUnix =
    tx.blockTime && tx.blockTime > 0
      ? tx.blockTime
      : (input.fallbackTime ?? 0);
  if (timestampUnix <= 0) {
    return null;
  }

  const tokenAmount = uiFromAtoms(soldAtoms, decimals || 0);
  const quoteAmount = uiFromAtoms(quoteAtoms, quoteDecimals);
  const tradeId = `${input.txHash}:${input.wallet}`;
  return {
    wallet: input.wallet,
    txHash: input.txHash,
    tradeId,
    timestampUnix,
    tokenAmount,
    tokenAtoms: soldAtoms,
    quoteAmount,
    quoteAsset,
    priceQuote: priceFromAmounts(quoteAmount, tokenAmount),
    supplyShareBps: supplyShareBps(soldAtoms, input.supplyAtoms),
  };
}

export function sellAlertText(
  tokenAmount: string,
  symbol: string,
  quoteAmount: string,
  quoteAsset: string,
): string {
  return `Watched wallet sold ${tokenAmount} ${symbol} for ${quoteAmount} ${quoteAsset}.`;
}
