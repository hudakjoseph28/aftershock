import type { TapeTrade } from "@/lib/market-tape/types";
import type {
  FundingFact,
  SolFlow,
  SuspectedLink,
} from "./types";

function addLink(
  links: Map<string, SuspectedLink>,
  wallet: string,
  reason: string,
  evidence: string[],
): void {
  if (!wallet || evidence.length === 0) return;
  const key = `${wallet}:${reason}`;
  const existing = links.get(key);
  if (existing) {
    for (const line of evidence) {
      if (!existing.evidence.includes(line)) existing.evidence.push(line);
    }
    return;
  }
  links.set(key, { wallet, reason, evidence: [...evidence] });
}

export function suspectedLinksForWallet(options: {
  wallet: string;
  symbol: string;
  flows: SolFlow[];
  tape: TapeTrade[];
  funding: Map<string, FundingFact>;
  peerWallets: string[];
}): SuspectedLink[] {
  const { wallet, symbol, flows, tape, funding, peerWallets } = options;
  const links = new Map<string, SuspectedLink>();
  const selfFund = funding.get(wallet);

  for (const flow of flows) {
    for (const hop of flow.hops) {
      if (hop.from !== wallet && hop.hop === 1) continue;
      if (hop.hop === 1 && hop.from === wallet) {
        addLink(links, hop.to, "received-sol-after-sell", [
          `Received ${hop.solAmount} SOL from ${wallet} in ${hop.txHash} after sell ${flow.fromSellTx}.`,
        ]);
      }
      if (hop.hop === 2) {
        addLink(links, hop.to, "received-sol-two-hops-after-sell", [
          `Received ${hop.solAmount} SOL from ${hop.from} in ${hop.txHash} within 2 hops of sell ${flow.fromSellTx}.`,
        ]);
      }
    }
    for (const buy of flow.buybackEvidence) {
      addLink(links, buy.wallet, "bought-back-after-sell", [
        `Bought ${buy.tokenAmount} ${symbol} for ${buy.quoteAmount} SOL in ${buy.txHash} after sell ${flow.fromSellTx}.`,
      ]);
    }
  }

  if (selfFund?.status === "known" && selfFund.funder) {
    for (const peer of peerWallets) {
      if (peer === wallet) continue;
      const other = funding.get(peer);
      if (other?.status === "known" && other.funder && other.funder === selfFund.funder) {
        const evidence = [
          `Both wallets received their first SOL from ${selfFund.funder}.`,
        ];
        if (selfFund.txHash) {
          evidence.push(
            `${wallet} first SOL came from ${selfFund.funder} in ${selfFund.txHash}.`,
          );
        }
        if (other.txHash) {
          evidence.push(
            `${peer} first SOL came from ${other.funder} in ${other.txHash}.`,
          );
        }
        const peerBought = tape.find(
          (trade) =>
            trade.wallet === peer &&
            trade.side === "buy" &&
            flows.some((flow) => {
              const sell = tape.find((row) => row.txHash === flow.fromSellTx);
              return sell ? trade.timestampUnix >= sell.timestampUnix : false;
            }),
        );
        if (peerBought) {
          evidence.push(
            `Linked wallet bought ${symbol} after this wallet sold.`,
          );
        }
        addLink(links, peer, "funded-by-same-source", evidence);
      }
    }
  }

  return [...links.values()].filter((row) => row.evidence.length > 0);
}
