import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { estimateCostBasis } from "@/lib/sell-likelihood/cost-basis";
import { detectLinkedClusters } from "@/lib/sell-likelihood/clusters";
import {
  costBasisFactor,
  linkedClustersFactor,
  sellHistoryFactor,
  sellLikelihoodFactor,
} from "@/lib/sell-likelihood/confidence-factors";
import { scoreSellLikelihood } from "@/lib/sell-likelihood/score";
import { observedSellHistory } from "@/lib/sell-likelihood/sell-history";
import { UNKNOWN_COST_BASIS, UNKNOWN_FUNDING_SOURCE, UNKNOWN_SELL_HISTORY } from "@/lib/sell-likelihood/types";
import type { TapeTrade } from "@/lib/market-tape/types";
import { redactSecrets } from "@/lib/wallet-analytics/helius";

const WALLET = "Holder111111111111111111111111111111111111";
const OTHER = "Linked11111111111111111111111111111111111";
const FUNDER = "Funder111111111111111111111111111111111";

function trade(
  partial: Partial<TapeTrade> & Pick<TapeTrade, "id" | "side" | "wallet">,
): TapeTrade {
  return {
    txHash: partial.txHash ?? partial.id,
    timestampUnix: partial.timestampUnix ?? 1_798_675_100,
    blockNumber: partial.blockNumber ?? 312_000_111,
    txIndex: 0,
    poolAddress: "Pool111111111111111111111111111111111111111",
    tokenAmount: partial.tokenAmount ?? "1000",
    quoteAmount: partial.quoteAmount ?? "1",
    priceQuote: "0.001",
    ...partial,
  };
}

describe("sell likelihood unit cases", () => {
  it("estimates cost basis and PnL multiple from observed buys", () => {
    const estimated = estimateCostBasis({
      wallet: WALLET,
      tradesOldestFirst: [
        trade({
          id: "b1",
          side: "buy",
          wallet: WALLET,
          tokenAmount: "1000",
          quoteAmount: "4.1",
        }),
      ],
      remainingBag: "1000",
      currentPrice: "0.012505",
      quoteAsset: "SOL",
      tapeKnown: true,
    });
    assert.equal(estimated.costBasis.status, "estimated");
    assert.equal(estimated.costBasis.method, "average-observed-buys");
    assert.equal(estimated.costBasis.quoteAsset, "SOL");
    assert.ok(estimated.costBasis.quotePerToken);
    assert.equal(estimated.unrealizedPnlMultiple, 3.05);
  });

  it("leaves cost basis unknown when the bag does not match the tape", () => {
    const unknown = estimateCostBasis({
      wallet: WALLET,
      tradesOldestFirst: [
        trade({
          id: "b1",
          side: "buy",
          wallet: WALLET,
          tokenAmount: "1000",
          quoteAmount: "4.1",
        }),
      ],
      remainingBag: "400",
      currentPrice: "0.012505",
      quoteAsset: "SOL",
      tapeKnown: true,
    });
    assert.equal(unknown.costBasis.status, "unknown");
    assert.equal(unknown.costBasis.quotePerToken, null);
    assert.equal(unknown.unrealizedPnlMultiple, null);
  });

  it("reports sell history share from observed sells", () => {
    const history = observedSellHistory({
      trades: [
        trade({
          id: "b1",
          side: "buy",
          wallet: WALLET,
          tokenAmount: "25000000",
          quoteAmount: "100",
        }),
        trade({
          id: "s1",
          side: "sell",
          wallet: WALLET,
          tokenAmount: "4000000",
          quoteAmount: "20",
          timestampUnix: 1_798_675_200,
        }),
        trade({
          id: "s2",
          side: "sell",
          wallet: WALLET,
          tokenAmount: "4250000",
          quoteAmount: "22",
          timestampUnix: 1_798_675_300,
        }),
      ],
      remainingBag: "16750000",
      tapeKnown: true,
    });
    assert.equal(history.status, "ok");
    assert.equal(history.hasSold, true);
    assert.equal(history.sellCount, 2);
    assert.equal(history.soldShareBps, 3300);
  });

  it("does not invent sell history when the tape is missing", () => {
    const history = observedSellHistory({
      trades: [],
      remainingBag: "1000",
      tapeKnown: false,
    });
    assert.deepEqual(history, UNKNOWN_SELL_HISTORY);
  });

  it("treats a loaded tape with no wallet trades as no observed sells", () => {
    const history = observedSellHistory({
      trades: [],
      remainingBag: "1000",
      tapeKnown: true,
    });
    assert.equal(history.status, "ok");
    assert.equal(history.hasSold, false);
    assert.equal(history.sellCount, 0);
    assert.equal(history.soldShareBps, 0);
  });

  it("detects shared-funder, same-block, and bundle clusters with evidence", () => {
    const clusters = detectLinkedClusters({
      wallets: [WALLET, OTHER],
      fundingByWallet: new Map([
        [WALLET, FUNDER],
        [OTHER, FUNDER],
      ]),
      fundingKnown: true,
      trades: [
        trade({ id: "b1", side: "buy", wallet: WALLET, blockNumber: 312_000_111 }),
        trade({ id: "b2", side: "buy", wallet: OTHER, blockNumber: 312_000_111 }),
      ],
      tapeKnown: true,
      bundles: [
        {
          label: "Suspected bundle",
          source: "same-slot-early-buyers",
          walletCount: 2,
          wallets: [
            { owner: WALLET, amount: "1000" },
            { owner: OTHER, amount: "1000" },
          ],
          evidence: ["2 wallets received tokens in launch slot 312000111."],
        },
      ],
      bundlesKnown: true,
      symbol: "FARTCOIN",
    });
    assert.equal(clusters.known, true);
    const rows = clusters.byWallet.get(WALLET) ?? [];
    assert.equal(rows.some((row) => row.kind === "shared-funder"), true);
    assert.equal(rows.some((row) => row.kind === "same-block-buys"), true);
    assert.equal(rows.some((row) => row.kind === "bundle"), true);
    for (const row of rows) {
      assert.ok(row.evidence.length > 0);
    }
  });

  it("returns null sell likelihood when cost, history, and clusters are unknown", () => {
    const scored = scoreSellLikelihood({
      costBasis: UNKNOWN_COST_BASIS("SOL"),
      unrealizedPnlMultiple: null,
      sellHistory: UNKNOWN_SELL_HISTORY,
      fundingSource: UNKNOWN_FUNDING_SOURCE,
      linkedClusters: null,
      supplyShareBps: 250,
    });
    assert.equal(scored.sellLikelihood, null);
    assert.deepEqual(scored.sellLikelihoodReasons, []);
  });

  it("scores a profitable partial seller with a same-block cluster", () => {
    const scored = scoreSellLikelihood({
      costBasis: {
        status: "estimated",
        quotePerToken: "0.00000410",
        quoteAsset: "SOL",
        method: "average-observed-buys",
      },
      unrealizedPnlMultiple: 3.05,
      sellHistory: {
        status: "ok",
        hasSold: true,
        soldShareBps: 3300,
        soldAmount: "8250000",
        sellCount: 2,
      },
      fundingSource: {
        status: "known",
        address: FUNDER,
        kind: "top-holder",
        label: "Funded by another top holder",
      },
      linkedClusters: [
        {
          id: "cluster-1",
          kind: "same-block-buys",
          wallets: [WALLET, OTHER],
          evidence: ["Both wallets bought FARTCOIN in slot 312000111."],
        },
      ],
      supplyShareBps: 250,
    });
    assert.equal(typeof scored.sellLikelihood, "number");
    assert.ok((scored.sellLikelihood ?? -1) >= 0);
    assert.ok((scored.sellLikelihood ?? 101) <= 100);
    assert.ok(scored.sellLikelihoodReasons.length > 0);
    assert.equal(
      scored.sellLikelihoodReasons.some((line) => line.includes("3.05")),
      true,
    );
  });

  it("maps v7 wallet-confidence factors from the contract rules", () => {
    assert.equal(
      costBasisFactor({
        costBasis: {
          status: "estimated",
          quotePerToken: "0.00000410",
          quoteAsset: "SOL",
          method: "average-observed-buys",
        },
        unrealizedPnlMultiple: 3.05,
      }).points,
      -5,
    );
    assert.equal(
      sellHistoryFactor({
        status: "ok",
        hasSold: true,
        soldShareBps: 3300,
        soldAmount: "8250000",
        sellCount: 2,
      }).points,
      -6,
    );
    assert.equal(
      linkedClustersFactor([
        {
          id: "cluster-1",
          kind: "same-block-buys",
          wallets: [WALLET, OTHER],
          evidence: ["Both wallets bought FARTCOIN in slot 312000111."],
        },
      ]).points,
      -10,
    );
    assert.equal(sellLikelihoodFactor(72).points, -7);
    assert.equal(costBasisFactor({
      costBasis: UNKNOWN_COST_BASIS("SOL"),
      unrealizedPnlMultiple: null,
    }).points, null);
  });

  it("redacts a Helius key if one appears in an error string", () => {
    const previous = process.env.HELIUS_API_KEY;
    process.env.HELIUS_API_KEY = "test-helius-secret-key";
    try {
      const redacted = redactSecrets(
        "https://api.helius.xyz/v0/addresses/x/transactions?api-key=test-helius-secret-key",
      );
      assert.equal(redacted.includes("test-helius-secret-key"), false);
    } finally {
      if (previous === undefined) delete process.env.HELIUS_API_KEY;
      else process.env.HELIUS_API_KEY = previous;
    }
  });
});
