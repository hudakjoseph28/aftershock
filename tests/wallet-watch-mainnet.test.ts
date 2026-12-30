import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SAMPLE_LIVE_MINT } from "@/lib/live-token/constants";
import { loadHolders } from "@/lib/live-token/holders";
import { loadPoolState } from "@/lib/live-token/pool";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { watchWallets, pollWalletWatch } from "@/lib/wallet-watch/index";
import { loadTokenAnalytics } from "@/lib/token-analytics/index";
import { loadMarketTape } from "@/lib/market-tape/fetch";

const MIGRATED_V2_MINT = "J5HCtfNxMMqijXYsRqWnxp9VDR1gKzG1p3qEBZm3BAGS";
const CURVE_AUTHORITY = "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM";
const DAMM_AUTHORITY = "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC";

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

describe("wallet watch and analytics mainnet", () => {
  it("watches real GME tape trades and polls from a cursor", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const resolved = await resolveLiveAddress(SAMPLE_LIVE_MINT);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    const tape = await loadMarketTape(resolved.value);
    assert.ok(tape.trades.length > 0, "GME tape should return keyless trades");
    const wallets = [...new Set(tape.trades.map((trade) => trade.wallet))].slice(0, 3);
    const watched = await watchWallets({
      mint: SAMPLE_LIVE_MINT,
      wallets,
      tradeLimit: 5,
    });
    assert.equal(watched.ok, true);
    if (!watched.ok) return;
    assert.equal(watched.value.mint, SAMPLE_LIVE_MINT);
    assert.equal(watched.value.defaults.source, "research-v5");
    assert.equal(watched.value.defaults.followOnWindowSeconds, 30);
    assert.equal(watched.value.defaults.lookbackSeconds, 30);
    const first = watched.value.wallets[0];
    assert.ok(first);
    assert.ok((first?.trades.length ?? 0) > 0);
    const sample = first?.trades[0];
    assert.match(sample?.explanation ?? "", /^(Bought|Sold) /);
    assert.ok(sample?.tokenAmount);
    assert.equal(typeof sample?.priceImpactBps, "number");
    assert.equal(typeof sample?.supplyShareBps, "number");

    const polled = await pollWalletWatch({
      mint: SAMPLE_LIVE_MINT,
      wallets,
      cursor: watched.value.cursor,
    });
    assert.equal(polled.ok, true);
    if (polled.ok) {
      assert.equal(polled.value.newTradeCount, 0);
      assert.equal(polled.value.changed, false);
    }
  });

  it("builds GME analytics without pool inventory holders", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const analytics = await loadTokenAnalytics({
      mint: SAMPLE_LIVE_MINT,
      topHolderLimit: 3,
      walletLimit: 8,
    });
    assert.equal(analytics.ok, true);
    if (!analytics.ok) return;
    assert.equal(analytics.value.mint, SAMPLE_LIVE_MINT);
    assert.ok(analytics.value.tapeTradeCount > 0);
    assert.ok(analytics.value.volume.buyCount + analytics.value.volume.sellCount > 0);
    assert.equal(
      analytics.value.topHolderSells.some((row) => row.owner === CURVE_AUTHORITY),
      false,
    );
    assert.equal(
      analytics.value.excludedInventory.some((row) => row.owner === CURVE_AUTHORITY),
      true,
    );
    for (const row of analytics.value.wallets) {
      if (row.realizedPnlStatus === "cost-basis-unknown") {
        assert.equal(row.realizedPnlQuote, null);
      }
    }
    const quoted = analytics.value.topHolderSells.find((row) => row.status === "quoted");
    if (quoted?.priceImpact) {
      assert.equal(typeof quoted.priceImpact.impactBps, "number");
    }
  });

  it("loads SAN analytics and keeps DAMM vault inventory out of sells", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const resolved = await resolveLiveAddress(MIGRATED_V2_MINT);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    const pool = await loadPoolState(resolved.value);
    const holders = await loadHolders(
      resolved.value,
      pool.decimals,
      pool.supplyAtoms,
    );
    const analytics = await loadTokenAnalytics({
      mint: MIGRATED_V2_MINT,
      topHolderLimit: 3,
      walletLimit: 6,
    });
    assert.equal(analytics.ok, true);
    if (!analytics.ok) return;
    assert.equal(analytics.value.mint, MIGRATED_V2_MINT);
    assert.equal(
      analytics.value.topHolderSells.some((row) => row.owner === DAMM_AUTHORITY),
      false,
    );
    if (holders.freshness.status !== "unknown") {
      assert.equal(
        holders.holders.some((row) => row.owner === DAMM_AUTHORITY),
        false,
      );
    }
    const tape = await loadMarketTape(resolved.value);
    if (tape.trades.length > 0) {
      const wallet = tape.trades[0]?.wallet;
      assert.ok(wallet);
      const watched = await watchWallets({
        mint: MIGRATED_V2_MINT,
        wallets: [wallet!],
        tradeLimit: 3,
      });
      assert.equal(watched.ok, true);
      if (watched.ok) {
        assert.ok((watched.value.wallets[0]?.trades.length ?? 0) > 0);
      }
    }
  });
});
