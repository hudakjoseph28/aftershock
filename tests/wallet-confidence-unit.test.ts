import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  scoreFromSnapshot,
  type ConfidenceSnapshot,
} from "@/lib/wallet-confidence/load";
import { scoreWallet, type WalletFactorInputs } from "@/lib/wallet-confidence/score";
import { WALLET_CONFIDENCE_WEIGHTS } from "@/lib/wallet-confidence/weights";
import type { TapeTrade } from "@/lib/market-tape/types";

const SAFE = "Safe111111111111111111111111111111111111111";
const RISKY = "Risky11111111111111111111111111111111111111";
const QUIET = "Quiet1111111111111111111111111111111111111";

function highInputs(): WalletFactorInputs {
  return {
    wallet: SAFE,
    concentration: { status: "known", supplyShareBps: 40 },
    unrealizedProfitVsLiquidity: {
      status: "known",
      paperProfitQuote: 2,
      quoteReserve: 100,
    },
    bundleInsiderLinks: { status: "known" },
    fundingSource: { status: "known", kind: "other", source: "Cex111" },
    recentSelling: { status: "known", soldShareOfBag: 0 },
    recyclingProceeds: {
      status: "known",
      recipientBoughtBack: false,
      linkedWalletBoughtBack: false,
    },
    costBasis: {
      costBasis: {
        status: "estimated",
        quotePerToken: "0.001",
        quoteAsset: "SOL",
        method: "average-observed-buys",
      },
      unrealizedPnlMultiple: 1,
    },
    sellHistory: {
      status: "ok",
      hasSold: false,
      soldShareBps: 0,
      soldAmount: "0",
      sellCount: 0,
    },
    linkedClusters: [],
    sellLikelihood: 0,
  };
}

function concerningInputs(): WalletFactorInputs {
  return {
    wallet: RISKY,
    concentration: { status: "known", supplyShareBps: 600 },
    unrealizedProfitVsLiquidity: {
      status: "known",
      paperProfitQuote: 20,
      quoteReserve: 100,
    },
    bundleInsiderLinks: {
      status: "known",
      inCluster: true,
      evidence: "Wallet is in a suspected bundle with same-slot buys.",
    },
    fundingSource: { status: "known", kind: "top-holder", source: "Top111" },
    recentSelling: { status: "known", soldShareOfBag: 0.33 },
    recyclingProceeds: {
      status: "known",
      linkedWalletBoughtBack: true,
    },
    costBasis: {
      costBasis: {
        status: "estimated",
        quotePerToken: "0.00000410",
        quoteAsset: "SOL",
        method: "average-observed-buys",
      },
      unrealizedPnlMultiple: 3.05,
    },
    sellHistory: {
      status: "ok",
      hasSold: true,
      soldShareBps: 3300,
      soldAmount: "8250000",
      sellCount: 2,
    },
    linkedClusters: [
      {
        id: "cluster-1",
        kind: "same-block-buys",
        wallets: [RISKY, "Linked11111111111111111111111111111111111"],
        evidence: ["Both wallets bought FARTCOIN in slot 312000111."],
      },
    ],
    sellLikelihood: 72,
  };
}

function trade(
  partial: Partial<TapeTrade> & Pick<TapeTrade, "id" | "side" | "wallet">,
): TapeTrade {
  return {
    txHash: partial.txHash ?? partial.id,
    timestampUnix: partial.timestampUnix ?? 1_798_675_100,
    blockNumber: 1,
    txIndex: 0,
    poolAddress: "Pool111111111111111111111111111111111111111",
    tokenAmount: partial.tokenAmount ?? "1000",
    quoteAmount: partial.quoteAmount ?? "1",
    priceQuote: "0.001",
    ...partial,
  };
}

describe("wallet confidence scoring", () => {
  it("returns a high score when every factor looks safe", () => {
    const scored = scoreWallet(highInputs());
    assert.equal(scored.scoreStatus, "ok");
    assert.equal(scored.score, 100);
    assert.deepEqual(
      scored.factors.map((factor) => factor.points),
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    );
    assert.deepEqual(WALLET_CONFIDENCE_WEIGHTS, {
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
    });
  });

  it("returns a concerning score near 30 when risk factors fire", () => {
    const scored = scoreWallet(concerningInputs());
    assert.equal(scored.scoreStatus, "ok");
    assert.equal(scored.factors.find((f) => f.id === "concentration")?.points, -12);
    assert.equal(
      scored.factors.find((f) => f.id === "unrealizedProfitVsLiquidity")?.points,
      -8,
    );
    assert.equal(scored.factors.find((f) => f.id === "bundleInsiderLinks")?.points, -20);
    assert.equal(scored.factors.find((f) => f.id === "fundingSource")?.points, -8);
    assert.equal(scored.factors.find((f) => f.id === "recentSelling")?.points, -10);
    assert.equal(scored.factors.find((f) => f.id === "recyclingProceeds")?.points, -10);
    assert.equal(scored.factors.find((f) => f.id === "costBasis")?.points, -5);
    assert.equal(scored.factors.find((f) => f.id === "sellHistory")?.points, -6);
    assert.equal(scored.factors.find((f) => f.id === "linkedClusters")?.points, -10);
    assert.equal(
      scored.factors.find((f) => f.id === "sellLikelihoodFactor")?.points,
      -7,
    );
    assert.equal(scored.score, 4);
    assert.ok((scored.score ?? 100) <= 39);
  });

  it("returns a null score when three or more factors are unknown", () => {
    const scored = scoreWallet({
      wallet: QUIET,
      concentration: { status: "known", supplyShareBps: 110 },
      unrealizedProfitVsLiquidity: { status: "unknown" },
      bundleInsiderLinks: { status: "unknown" },
      fundingSource: { status: "unknown" },
      recentSelling: { status: "known", soldShareOfBag: 0 },
      recyclingProceeds: { status: "unknown" },
    });
    assert.equal(scored.score, null);
    assert.equal(scored.scoreStatus, "insufficient-data");
    assert.equal(
      scored.factors.filter((factor) => factor.points === null).length,
      8,
    );
    assert.equal(scored.factors.find((f) => f.id === "concentration")?.points, -2);
  });

  it("does not invent values for missing snapshot fields", () => {
    const snapshot: ConfidenceSnapshot = {
      mint: "Mint111111111111111111111111111111111111111",
      inputKind: "mint",
      poolAddress: "Pool111111111111111111111111111111111111111",
      supplyAtoms: BigInt(1_000_000),
      decimals: 6,
      priceQuote: "0.001",
      quoteReserve: null,
      holdersKnown: false,
      holders: [],
      inventoryOwners: new Set(),
      bundlesKnown: false,
      bundleMembers: new Set(),
      bundleLinks: new Map(),
      tapeKnown: false,
      trades: [
        trade({ id: "t1", side: "buy", wallet: QUIET, tokenAmount: "1000" }),
      ],
      bags: new Map([[QUIET, null]]),
    };
    const scored = scoreFromSnapshot(QUIET, snapshot, {
      funding: { status: "unknown" },
      recycling: { status: "unknown" },
    });
    assert.equal(scored.score, null);
    assert.equal(scored.scoreStatus, "insufficient-data");
    for (const factor of scored.factors) {
      if (factor.id === "recentSelling") continue;
      assert.equal(factor.points, null);
    }
  });
});
