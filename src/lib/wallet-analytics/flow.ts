import { asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade } from "@/lib/market-tape/types";
import { outgoingTransfers } from "./transfers";
import type {
  BuybackEvidence,
  HistoryClient,
  SolFlow,
  SolHop,
  TraceStatus,
} from "./types";

const MAX_HOP_RECIPIENTS = 6;
const MAX_LARGE_SELLS = 4;

export function largeSells(
  trades: TapeTrade[],
  largeSellSol: number,
): TapeTrade[] {
  return trades
    .filter(
      (trade) =>
        trade.side === "sell" && asNumber(trade.quoteAmount) >= largeSellSol,
    )
    .slice(-MAX_LARGE_SELLS);
}

function buybacksAfter(
  tape: TapeTrade[],
  wallets: Set<string>,
  afterUnix: number,
): BuybackEvidence[] {
  const out: BuybackEvidence[] = [];
  const seen = new Set<string>();
  for (const trade of tape) {
    if (trade.side !== "buy") continue;
    if (trade.timestampUnix < afterUnix) continue;
    if (!wallets.has(trade.wallet)) continue;
    const id = `${trade.wallet}:${trade.txHash}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      wallet: trade.wallet,
      txHash: trade.txHash,
      tokenAmount: trade.tokenAmount,
      quoteAmount: trade.quoteAmount,
    });
  }
  return out;
}

function worse(a: TraceStatus, b: TraceStatus): TraceStatus {
  if (a === "unknown" || b === "unknown") return "unknown";
  if (a === "partial" || b === "partial") return "partial";
  return "complete";
}

export async function traceSellFlow(options: {
  seller: string;
  sell: TapeTrade;
  hopLimit: number;
  history: HistoryClient;
  tape: TapeTrade[];
  linkedWallets: Set<string>;
}): Promise<SolFlow> {
  const { seller, sell, hopLimit, history, tape, linkedWallets } = options;
  const hops: SolHop[] = [];
  let status: TraceStatus = "complete";

  const hop1 = await history.listTransfersAfter(seller, sell.timestampUnix, 20);
  status = worse(status, hop1.status);
  const firstHops = outgoingTransfers(hop1.transfers, seller, sell.timestampUnix)
    .filter((row) => row.txHash !== sell.txHash)
    .slice(0, MAX_HOP_RECIPIENTS);

  for (const row of firstHops) {
    hops.push({
      hop: 1,
      from: row.from,
      to: row.to,
      solAmount: row.solAmount,
      txHash: row.txHash,
    });
  }

  if (hopLimit >= 2) {
    for (const row of firstHops) {
      const hop2 = await history.listTransfersAfter(
        row.to,
        row.timestampUnix,
        12,
      );
      status = worse(status, hop2.status);
      const next = outgoingTransfers(hop2.transfers, row.to, row.timestampUnix)
        .filter((transfer) => transfer.txHash !== row.txHash)
        .slice(0, 3);
      for (const transfer of next) {
        hops.push({
          hop: 2,
          from: transfer.from,
          to: transfer.to,
          solAmount: transfer.solAmount,
          txHash: transfer.txHash,
        });
      }
    }
  }

  if (status === "unknown") {
    return {
      fromSellTx: sell.txHash,
      hops,
      traceStatus: "unknown",
      recipientBoughtBack: null,
      linkedWalletBoughtBack: null,
      buybackEvidence: [],
    };
  }

  const recipients = new Set(
    hops.filter((hop) => hop.hop === 1).map((hop) => hop.to),
  );
  const hop2Wallets = new Set(
    hops.filter((hop) => hop.hop === 2).map((hop) => hop.to),
  );
  const linked = new Set([...linkedWallets, ...hop2Wallets]);
  for (const wallet of recipients) {
    linked.delete(wallet);
  }
  linked.delete(seller);

  const recipientEvidence = buybacksAfter(tape, recipients, sell.timestampUnix);
  const linkedEvidence = buybacksAfter(tape, linked, sell.timestampUnix);
  const evidence = [...recipientEvidence, ...linkedEvidence];

  return {
    fromSellTx: sell.txHash,
    hops,
    traceStatus: hops.length === 0 && status === "complete" ? "complete" : status,
    recipientBoughtBack: recipientEvidence.length > 0,
    linkedWalletBoughtBack: linkedEvidence.length > 0,
    buybackEvidence: evidence,
  };
}
