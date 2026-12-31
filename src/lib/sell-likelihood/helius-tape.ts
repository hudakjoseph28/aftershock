import {
  fetchHeliusAddressTransactions,
  heliusConfigured,
  type HeliusEnhancedTx,
} from "@/lib/wallet-analytics/helius";
import { asDecimal } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";

interface HeliusTokenTransfer {
  mint?: string;
  fromUserAccount?: string;
  toUserAccount?: string;
  tokenAmount?: number;
}

interface HeliusSwapEvent {
  nativeInput?: { amount?: number; account?: string };
  nativeOutput?: { amount?: number; account?: string };
  tokenInputs?: Array<{
    mint?: string;
    tokenAmount?: number;
    userAccount?: string;
  }>;
  tokenOutputs?: Array<{
    mint?: string;
    tokenAmount?: number;
    userAccount?: string;
  }>;
}

type HeliusTx = HeliusEnhancedTx & {
  slot?: number;
  tokenTransfers?: HeliusTokenTransfer[];
  events?: { swap?: HeliusSwapEvent };
};

const LAMPORTS = 1_000_000_000;

function swapTrade(
  wallet: string,
  mint: string,
  tx: HeliusTx,
): TapeTrade | null {
  const swap = tx.events?.swap;
  if (!swap || !tx.signature || !tx.timestamp) return null;
  const tokenOut = (swap.tokenOutputs ?? []).find(
    (row) => row.mint === mint && row.userAccount === wallet,
  );
  const tokenIn = (swap.tokenInputs ?? []).find(
    (row) => row.mint === mint && row.userAccount === wallet,
  );
  const nativeIn = swap.nativeInput?.account === wallet ? swap.nativeInput.amount ?? 0 : 0;
  const nativeOut =
    swap.nativeOutput?.account === wallet ? swap.nativeOutput.amount ?? 0 : 0;

  if (tokenOut && (tokenOut.tokenAmount ?? 0) > 0 && nativeIn > 0) {
    const tokens = tokenOut.tokenAmount ?? 0;
    const quote = nativeIn / LAMPORTS;
    return {
      id: `helius:${tx.signature}:buy`,
      txHash: tx.signature,
      wallet,
      side: "buy",
      timestampUnix: tx.timestamp,
      blockNumber: tx.slot ?? 0,
      txIndex: null,
      poolAddress: "",
      tokenAmount: asDecimal(tokens),
      quoteAmount: asDecimal(quote),
      priceQuote: asDecimal(quote / tokens),
    };
  }
  if (tokenIn && (tokenIn.tokenAmount ?? 0) > 0 && nativeOut > 0) {
    const tokens = tokenIn.tokenAmount ?? 0;
    const quote = nativeOut / LAMPORTS;
    return {
      id: `helius:${tx.signature}:sell`,
      txHash: tx.signature,
      wallet,
      side: "sell",
      timestampUnix: tx.timestamp,
      blockNumber: tx.slot ?? 0,
      txIndex: null,
      poolAddress: "",
      tokenAmount: asDecimal(tokens),
      quoteAmount: asDecimal(quote),
      priceQuote: asDecimal(quote / tokens),
    };
  }
  return null;
}

export async function heliusWalletMintTrades(
  wallet: string,
  mint: string,
): Promise<TapeTrade[] | null> {
  if (!heliusConfigured()) return null;
  try {
    const rows = (await fetchHeliusAddressTransactions(wallet, {
      limit: 100,
    })) as HeliusTx[];
    const trades: TapeTrade[] = [];
    for (const tx of rows) {
      const trade = swapTrade(wallet, mint, tx);
      if (trade) trades.push(trade);
    }
    return trades.sort((a, b) => a.timestampUnix - b.timestampUnix);
  } catch {
    return null;
  }
}

export function mergeTapeTrades(base: TapeTrade[], extra: TapeTrade[]): TapeTrade[] {
  const seen = new Set(base.map((row) => `${row.txHash}:${row.wallet}:${row.side}`));
  const merged = [...base];
  for (const trade of extra) {
    const key = `${trade.txHash}:${trade.wallet}:${trade.side}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(trade);
  }
  return merged.sort((a, b) => a.timestampUnix - b.timestampUnix);
}
