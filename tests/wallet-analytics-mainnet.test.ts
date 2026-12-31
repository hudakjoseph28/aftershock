import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SAMPLE_LIVE_MINT } from "@/lib/live-token/constants";
import { heliusConfigured } from "@/lib/wallet-analytics/helius";
import { loadWalletAnalytics } from "@/lib/wallet-analytics/analytics";
import { loadMarketTape } from "@/lib/market-tape/fetch";
import { loadAnalyticsMarket } from "@/lib/wallet-analytics/market";

const FARTCOIN_MINT = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const FARTCOIN_PAIR = "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw";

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

describe("wallet analytics mainnet", () => {
  it("rejects a missing address", async () => {
    const result = await loadWalletAnalytics({ address: "" });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, "invalid-request");
    }
  });

  it("loads GME wallet analytics for a recent tape wallet", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const market = await loadAnalyticsMarket(SAMPLE_LIVE_MINT);
    assert.equal(market.ok, true);
    if (!market.ok) return;
    const tape = await loadMarketTape(market.value.tapeMarket);
    const wallet = tape.trades[0]?.wallet;
    if (!wallet) {
      t.skip("GME tape returned no trades");
      return;
    }
    const result = await loadWalletAnalytics({
      address: SAMPLE_LIVE_MINT,
      wallets: [wallet],
      tradeLimit: 5,
      largeSellSol: "1",
      hopLimit: 2,
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.mint, SAMPLE_LIVE_MINT);
    assert.equal(result.value.heliusUsed, heliusConfigured());
    assert.equal(JSON.stringify(result).includes("HELIUS_API_KEY"), false);
    const row = result.value.wallets[0];
    assert.ok(row);
    if ((row?.trades.length ?? 0) > 0) {
      assert.match(row?.trades[0]?.explanation ?? "", /^(Bought|Sold) /);
    }
    for (const link of row?.suspectedLinks ?? []) {
      assert.ok(link.evidence.length > 0);
    }
    for (const flow of row?.solFlows ?? []) {
      if (flow.traceStatus === "unknown") {
        assert.equal(flow.recipientBoughtBack, null);
        assert.equal(flow.linkedWalletBoughtBack, null);
      }
      assert.ok(flow.hops.every((hop) => hop.hop === 1 || hop.hop === 2));
    }
  });

  it("resolves Fartcoin from a mint and from the Raydium pair", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const mintMarket = await loadAnalyticsMarket(FARTCOIN_MINT);
    assert.equal(mintMarket.ok, true);
    if (!mintMarket.ok) return;
    assert.equal(mintMarket.value.mint, FARTCOIN_MINT);
    assert.equal(mintMarket.value.inputKind, "mint");

    const pairMarket = await loadAnalyticsMarket(FARTCOIN_PAIR);
    assert.equal(pairMarket.ok, true);
    if (!pairMarket.ok) return;
    assert.equal(pairMarket.value.mint, FARTCOIN_MINT);
    assert.equal(pairMarket.value.inputKind, "pair");
    assert.equal(pairMarket.value.poolAddress, FARTCOIN_PAIR);

    const tape = await loadMarketTape(pairMarket.value.tapeMarket);
    const seller =
      tape.trades.find((trade) => trade.side === "sell")?.wallet ??
      tape.trades[0]?.wallet ??
      pairMarket.value.holders[0]?.owner;
    if (!seller) {
      t.skip("Fartcoin tape and holders were both empty");
      return;
    }
    const result = await loadWalletAnalytics({
      address: FARTCOIN_PAIR,
      wallets: [seller],
      tradeLimit: 5,
      largeSellSol: "1",
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.mint, FARTCOIN_MINT);
    assert.equal(result.value.inputKind, "pair");
    assert.equal(result.value.poolAddress, FARTCOIN_PAIR);
    assert.equal(result.value.heliusUsed, heliusConfigured());
  });

  it("exercises the Helius tracing path only when a server key is present", async (t) => {
    if (!heliusConfigured()) {
      t.skip("HELIUS_API_KEY is not set");
      return;
    }
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const result = await loadWalletAnalytics({
      address: FARTCOIN_MINT,
      tradeLimit: 3,
      largeSellSol: "5",
      hopLimit: 2,
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.heliusUsed, true);
    const dumped = JSON.stringify(result);
    const key = process.env.HELIUS_API_KEY ?? "";
    assert.equal(key.length > 0 && dumped.includes(key), false);
  });
});
