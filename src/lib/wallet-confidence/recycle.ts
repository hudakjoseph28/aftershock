import { PublicKey } from "@solana/web3.js";
import {
  ensureMainnet,
  getSignaturesForAddress,
  withRpcRetry,
} from "@/lib/live-token/rpc";
import { asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { LARGE_SELL_SOL } from "./weights";
import type { RecyclingInput } from "./score";

interface ParsedIx {
  parsed?: {
    type?: string;
    info?: {
      source?: string;
      destination?: string;
      lamports?: number;
    };
  };
}

async function solRecipientsAfterSell(
  wallet: string,
  sellUnix: number,
): Promise<{ recipients: string[]; traced: boolean }> {
  try {
    const rows = await getSignaturesForAddress(new PublicKey(wallet), {
      limit: 15,
    });
    const recipients = new Set<string>();
    let parsedAny = false;
    let parsedCount = 0;
    for (const row of rows) {
      if (parsedCount >= 8) break;
      if ((row.blockTime ?? 0) + 5 < sellUnix) continue;
      const tx = await withRpcRetry(async () => {
        const connection = await ensureMainnet();
        return connection.getParsedTransaction(row.signature, {
          maxSupportedTransactionVersion: 0,
        });
      });
      if (!tx) continue;
      parsedAny = true;
      parsedCount += 1;
      const ixs = (tx.transaction.message.instructions ?? []) as ParsedIx[];
      for (const ix of ixs) {
        if (
          ix.parsed?.type === "transfer" &&
          ix.parsed.info?.source === wallet &&
          ix.parsed.info.destination &&
          (ix.parsed.info.lamports ?? 0) > 0
        ) {
          recipients.add(ix.parsed.info.destination);
        }
      }
    }
    return { recipients: [...recipients], traced: parsedAny || rows.length === 0 };
  } catch {
    return { recipients: [], traced: false };
  }
}

export async function traceRecycling(args: {
  wallet: string;
  mint: string;
  trades: TapeTrade[];
  tapeKnown: boolean;
  linkedWallets: Set<string>;
}): Promise<RecyclingInput> {
  if (!args.tapeKnown) {
    return { status: "unknown" };
  }
  const sells = args.trades.filter(
    (trade) =>
      trade.wallet === args.wallet &&
      trade.side === "sell" &&
      asNumber(trade.quoteAmount) >= LARGE_SELL_SOL,
  );
  if (sells.length === 0) {
    return {
      status: "known",
      linkedWalletBoughtBack: false,
      recipientBoughtBack: false,
    };
  }

  let traced = false;
  let recipientBoughtBack = false;
  let linkedWalletBoughtBack = false;
  for (const sell of sells) {
    const hop = await solRecipientsAfterSell(args.wallet, sell.timestampUnix);
    if (!hop.traced) {
      continue;
    }
    traced = true;
    const laterBuys = args.trades.filter(
      (trade) =>
        trade.side === "buy" &&
        trade.timestampUnix >= sell.timestampUnix &&
        trade.wallet !== args.wallet,
    );
    for (const recipient of hop.recipients) {
      if (laterBuys.some((trade) => trade.wallet === recipient)) {
        recipientBoughtBack = true;
      }
      if (args.linkedWallets.has(recipient)) {
        linkedWalletBoughtBack = true;
      }
    }
    if (
      laterBuys.some((trade) => args.linkedWallets.has(trade.wallet)) &&
      hop.recipients.length > 0
    ) {
      linkedWalletBoughtBack = true;
    }
  }

  if (!traced) {
    return { status: "unknown" };
  }
  return {
    status: "known",
    recipientBoughtBack,
    linkedWalletBoughtBack,
  };
}
