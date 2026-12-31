import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clearLiveTokenCache } from "@/lib/live-token/cache";
import { loadLiveToken } from "@/lib/live-token/load";
import {
  SAMPLE_LIVE_MINT,
  SAMPLE_MIGRATED_MINT,
} from "@/lib/live-token/constants";

const PREBOND_PUMP = "8HzL8naU9BFzFxmHfZ9o3oQH8d82pT9hKpHuNqYKpump";

async function networkAvailable(): Promise<boolean> {
  try {
    const response = await fetch("https://solana-rpc.publicnode.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

describe("pre-bond and post-bond live candles", () => {
  it("loads real candles for the required pre-bond pump.fun mint", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    clearLiveTokenCache();
    const loaded = await loadLiveToken({
      address: PREBOND_PUMP,
      candleLimit: 50,
    });
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    assert.equal(loaded.value.snapshot.mint, PREBOND_PUMP);
    assert.ok(
      loaded.value.snapshot.candles.length > 0,
      `expected candles, got ${loaded.value.freshness.candles.reason ?? "none"}`,
    );
    for (const candle of loaded.value.snapshot.candles) {
      assert.ok(candle.t > 0);
      assert.ok(Number(candle.close) > 0);
    }
    assert.notEqual(loaded.value.snapshot.source, "mock");
  });

  it("keeps post-bond sample charts populated when the source responds", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    clearLiveTokenCache();
    const dbc = await loadLiveToken({ address: SAMPLE_LIVE_MINT, candleLimit: 5 });
    assert.equal(dbc.ok, true);
    if (dbc.ok && dbc.value.freshness.candles.status !== "unknown") {
      assert.ok(dbc.value.snapshot.candles.length > 0);
    }

    const migrated = await loadLiveToken({
      address: SAMPLE_MIGRATED_MINT,
      candleLimit: 5,
    });
    assert.equal(migrated.ok, true);
    if (migrated.ok && migrated.value.freshness.candles.status !== "unknown") {
      assert.ok(migrated.value.snapshot.candles.length > 0);
    }
  });
});
