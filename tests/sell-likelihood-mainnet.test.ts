import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SAMPLE_LIVE_MINT } from "@/lib/live-token/constants";
import { enrichLiveToken } from "@/lib/live-token/load";
import { loadTokenAnalytics } from "@/lib/token-analytics/index";
import { loadWalletConfidence } from "@/lib/wallet-confidence/load";

const FART_MINT = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const FART_PAIR = "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw";
const PUMP_MIGRATED = "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh";

async function networkAvailable(): Promise<boolean> {
  try {
    const response = await fetch("https://api.mainnet.solana.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function assertLikelihoodShape(row: {
  costBasis?: { status?: string; quotePerToken?: string | null };
  unrealizedPnlMultiple?: number | null;
  sellHistory?: { status?: string; hasSold?: boolean | null };
  fundingSource?: { status?: string; kind?: string };
  linkedClusters?: Array<{ evidence?: string[] }>;
  sellLikelihood?: number | null;
  sellLikelihoodReasons?: string[];
}): void {
  assert.ok(row.costBasis);
  assert.ok(row.costBasis?.status === "estimated" || row.costBasis?.status === "unknown");
  if (row.costBasis?.status === "unknown") {
    assert.equal(row.costBasis.quotePerToken, null);
    assert.equal(row.unrealizedPnlMultiple, null);
  }
  assert.ok(row.sellHistory);
  assert.ok(row.fundingSource);
  assert.equal(Array.isArray(row.linkedClusters), true);
  for (const cluster of row.linkedClusters ?? []) {
    assert.ok((cluster.evidence ?? []).length > 0);
  }
  if (row.sellLikelihood === null) {
    assert.deepEqual(row.sellLikelihoodReasons ?? [], []);
  } else {
    assert.equal(typeof row.sellLikelihood, "number");
    assert.ok((row.sellLikelihood ?? -1) >= 0 && (row.sellLikelihood ?? 101) <= 100);
    assert.equal(Array.isArray(row.sellLikelihoodReasons), true);
  }
}

describe("sell likelihood live coins", () => {
  it("adds likely-to-sell fields on Fartcoin mint analytics and confidence", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const analytics = await loadTokenAnalytics({
      mint: FART_MINT,
      topHolderLimit: 3,
      walletLimit: 6,
    });
    assert.equal(analytics.ok, true);
    if (!analytics.ok) return;
    assert.equal(analytics.value.mint, FART_MINT);
    assert.ok(analytics.value.topHolders.length > 0);
    const holder = analytics.value.topHolders[0]!;
    assert.equal(typeof holder.wallet, "string");
    assert.equal(typeof holder.amount, "string");
    assert.equal(typeof holder.supplyShareBps, "number");
    assert.equal("isPoolInventory" in holder, true);
    assertLikelihoodShape(holder);
    assert.equal(JSON.stringify(analytics.value).includes("HELIUS_API_KEY"), false);

    const confidence = await loadWalletConfidence({
      address: FART_MINT,
      wallets: [holder.wallet],
    });
    assert.equal(confidence.ok, true);
    if (!confidence.ok) return;
    const scored = confidence.value.wallets[0]!;
    assert.equal(scored.wallet, holder.wallet);
    assert.ok(scored.factors.some((factor) => factor.id === "concentration"));
    assert.ok(scored.factors.some((factor) => factor.id === "sellLikelihoodFactor"));
    assertLikelihoodShape(scored);
    assert.equal(JSON.stringify(confidence.value).includes(process.env.HELIUS_API_KEY ?? "___none___"), false);
  });

  it("accepts the Fartcoin pair the same as the mint", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const analytics = await loadTokenAnalytics({
      mint: FART_PAIR,
      topHolderLimit: 2,
      walletLimit: 4,
    });
    assert.equal(analytics.ok, true);
    if (!analytics.ok) return;
    assert.equal(analytics.value.mint, FART_MINT);
    assert.equal(analytics.value.inputKind, "pair");
    if (analytics.value.topHolders[0]) {
      assertLikelihoodShape(analytics.value.topHolders[0]);
    }
  });

  it("enriches the Meteora sample mint without dropping v6 holder fields", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const enriched = await enrichLiveToken({
      address: SAMPLE_LIVE_MINT,
      candleLimit: 5,
    });
    assert.equal(enriched.ok, true);
    if (!enriched.ok) return;
    const holders = enriched.value.snapshot.holders;
    assert.ok(holders.length > 0);
    const row = holders.find((holder) => holder.isPoolInventory === false) ?? holders[0]!;
    assert.equal(typeof row.owner, "string");
    assert.equal(typeof row.amount, "string");
    assert.equal(typeof row.supplyShareBps, "number");
    assert.equal(typeof row.isPoolInventory, "boolean");
    assertLikelihoodShape(row);
  });

  it("runs likely-to-sell on a pump.fun origin mint", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const analytics = await loadTokenAnalytics({
      mint: PUMP_MIGRATED,
      topHolderLimit: 2,
      walletLimit: 4,
    });
    assert.equal(analytics.ok, true);
    if (!analytics.ok) return;
    assert.equal(analytics.value.mint, PUMP_MIGRATED);
    if (analytics.value.topHolders[0]) {
      assert.equal(typeof analytics.value.topHolders[0].wallet, "string");
      assertLikelihoodShape(analytics.value.topHolders[0]);
    }
  });
});
