import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clearLiveTokenCache } from "@/lib/live-token/cache";
import {
  SAMPLE_LIVE_MINT,
  SAMPLE_LIVE_POOL,
} from "@/lib/live-token/constants";
import { enrichLiveToken, loadLiveToken } from "@/lib/live-token/load";
import { DEFERRED_CREATOR_EVIDENCE } from "@/lib/live-token/snapshot";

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

describe("live-token fast and lazy paths", () => {
  it("returns chart and pool data without waiting on creator or bundles", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }

    clearLiveTokenCache();
    const started = Date.now();
    const loaded = await loadLiveToken({
      address: SAMPLE_LIVE_MINT,
      candleLimit: 5,
    });
    const elapsedMs = Date.now() - started;
    assert.equal(loaded.ok, true);
    if (!loaded.ok) {
      return;
    }

    const { snapshot, freshness } = loaded.value;
    assert.equal(snapshot.source, "mainnet");
    assert.equal(snapshot.mint, SAMPLE_LIVE_MINT);
    assert.equal(snapshot.pool.poolAddress, SAMPLE_LIVE_POOL);
    assert.ok(snapshot.pool.price.length > 0);
    assert.ok(snapshot.pool.sqrtPrice.length > 0);
    if (freshness.candles.status !== "unknown") {
      assert.ok(snapshot.candles.length > 0);
    }
    assert.equal(snapshot.holders.length, 0);
    assert.equal(freshness.holders.status, "unknown");
    assert.equal(snapshot.creator?.status, "unknown");
    assert.equal(
      snapshot.creator?.evidence.includes(DEFERRED_CREATOR_EVIDENCE),
      true,
    );
    assert.deepEqual(snapshot.suspectedBundles, []);
    assert.ok(
      elapsedMs < 20_000,
      `fast path took ${elapsedMs}ms, expected under 20s`,
    );

    const cachedStarted = Date.now();
    const cached = await loadLiveToken({
      address: SAMPLE_LIVE_MINT,
      candleLimit: 5,
    });
    const cachedMs = Date.now() - cachedStarted;
    assert.equal(cached.ok, true);
    assert.ok(cachedMs < 2_000, `cached fast path took ${cachedMs}ms`);
  });

  it("loads creator and bundle detection on the lazy path", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }

    const enriched = await enrichLiveToken({
      address: SAMPLE_LIVE_MINT,
      candleLimit: 5,
    });
    assert.equal(enriched.ok, true);
    if (!enriched.ok) {
      return;
    }
    const { snapshot } = enriched.value;
    assert.equal(snapshot.source, "mainnet");
    assert.equal(snapshot.creator?.status, "known");
    assert.equal(
      snapshot.creator?.wallet,
      "DtfLhjDinSS55ze1eirDuqMTtuhjuktbfcobwvzdpKa2",
    );
    assert.equal(snapshot.creator?.source, "bags-api");
    assert.equal(Array.isArray(snapshot.suspectedBundles), true);
    assert.equal(
      snapshot.creator?.evidence.includes(DEFERRED_CREATOR_EVIDENCE),
      false,
    );

    const merged = await loadLiveToken({
      address: SAMPLE_LIVE_MINT,
      candleLimit: 5,
    });
    assert.equal(merged.ok, true);
    if (merged.ok) {
      assert.equal(merged.value.snapshot.creator?.status, "known");
    }
  });
});
