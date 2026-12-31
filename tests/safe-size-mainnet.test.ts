import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SAMPLE_LIVE_MINT,
  SAMPLE_MIGRATED_MINT,
} from "@/lib/live-token/constants";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { runSafeSize } from "@/lib/safe-size/safe-size";

const PUMP_PREBOND = "8HzL8naU9BFzFxmHfZ9o3oQH8d82pT9hKpHuNqYKpump";
const PUMP_PREBOND_FALLBACK = "AQPMH3W4ujZ11khR7jDAn2oUaRC4i99dRC1rSbJWpump";
const FARTCOIN_MINT = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const FARTCOIN_PAIR = "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw";
const LAUNCHLAB_MINT = "AutUfmKdqYA4vsYZt7XQsz4NN9mLCM6mScYyDBkRNK1i";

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

function assertSafeSizeShape(value: {
  mint: string;
  quoteMethod: string;
  maxBuySol: string;
  limitingScenario: string;
  now: { buySol: string; tokensOut: string; exitSlippageBps: number };
  afterTop5Twap: {
    buySol: string;
    sellers: string[];
    durationMinutes: number;
    chunkCount: number;
  };
  curve: Array<{
    buySol: string;
    exitSlippageNowBps: number;
    exitSlippageAfterTop5TwapBps: number;
  }>;
  engine: { fakeMoney: true; wallet: false; transactions: false };
}) {
  assert.equal(value.engine.fakeMoney, true);
  assert.equal(value.engine.wallet, false);
  assert.equal(value.engine.transactions, false);
  assert.ok(
    ["dbc", "damm-v2", "aggregator", "constant-product"].includes(
      value.quoteMethod,
    ),
  );
  assert.ok(["now", "after-top-5-twap"].includes(value.limitingScenario));
  assert.ok(Number(value.maxBuySol) >= 0);
  assert.ok(value.curve.length >= 5);
  for (let i = 1; i < value.curve.length; i += 1) {
    assert.ok(Number(value.curve[i].buySol) >= Number(value.curve[i - 1].buySol));
  }
  assert.ok(value.afterTop5Twap.sellers.length > 0);
  if (value.maxBuySol !== "0") {
    assert.ok(
      value.curve.some((point) => point.buySol === value.maxBuySol),
      "curve must include maxBuySol",
    );
    assert.ok(value.now.exitSlippageBps <= 500);
  }
  assert.equal(value.afterTop5Twap.durationMinutes, 10);
  assert.equal(value.afterTop5Twap.chunkCount, 5);
}

async function pickPumpPrebond(): Promise<string> {
  for (const address of [PUMP_PREBOND, PUMP_PREBOND_FALLBACK]) {
    const resolved = await resolveLiveAddress(address);
    if (resolved.ok && resolved.value.activeVenue === "pumpfun-curve") {
      return address;
    }
  }
  return PUMP_PREBOND;
}

describe("safe-size mainnet", () => {
  it("sizes a pump.fun pre-bond mint", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const address = await pickPumpPrebond();
    const result = await runSafeSize({ address, curvePoints: 8 });
    assert.equal(result.ok, true, result.ok ? "" : result.error.message);
    if (!result.ok) return;
    assert.equal(result.value.mint, address);
    assertSafeSizeShape(result.value);
  });

  it("sizes a migrated Meteora DAMM v2 mint", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const result = await runSafeSize({
      address: SAMPLE_MIGRATED_MINT,
      curvePoints: 8,
    });
    assert.equal(result.ok, true, result.ok ? "" : result.error.message);
    if (!result.ok) return;
    assert.equal(result.value.mint, SAMPLE_MIGRATED_MINT);
    assert.ok(
      result.value.quoteMethod === "damm-v2" ||
        result.value.quoteMethod === "dbc" ||
        result.value.quoteMethod === "constant-product",
    );
    assertSafeSizeShape(result.value);
  });

  it("sizes a Meteora DBC mint", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    let result = await runSafeSize({
      address: SAMPLE_LIVE_MINT,
      curvePoints: 8,
    });
    if (!result.ok) {
      result = await runSafeSize({
        address: SAMPLE_LIVE_MINT,
        curvePoints: 8,
      });
    }
    assert.equal(result.ok, true, result.ok ? "" : result.error.message);
    if (!result.ok) return;
    assert.equal(result.value.mint, SAMPLE_LIVE_MINT);
    assert.ok(
      result.value.quoteMethod === "dbc" ||
        result.value.quoteMethod === "damm-v2" ||
        result.value.quoteMethod === "constant-product",
    );
    assertSafeSizeShape(result.value);
  });

  it("sizes a Raydium mint and pair", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const mintResult = await runSafeSize({
      address: FARTCOIN_MINT,
      curvePoints: 8,
    });
    assert.equal(mintResult.ok, true, mintResult.ok ? "" : mintResult.error.message);
    if (!mintResult.ok) return;
    assert.equal(mintResult.value.inputKind, "mint");
    assertSafeSizeShape(mintResult.value);

    const pairResult = await runSafeSize({
      address: FARTCOIN_PAIR,
      curvePoints: 8,
    });
    assert.equal(pairResult.ok, true, pairResult.ok ? "" : pairResult.error.message);
    if (!pairResult.ok) return;
    assert.equal(pairResult.value.inputKind, "pair");
    assert.equal(pairResult.value.poolAddress, FARTCOIN_PAIR);
    assertSafeSizeShape(pairResult.value);
  });

  it("sizes a LaunchLab mint", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    let result = await runSafeSize({
      address: LAUNCHLAB_MINT,
      curvePoints: 8,
    });
    if (!result.ok) {
      result = await runSafeSize({
        address: LAUNCHLAB_MINT,
        curvePoints: 8,
      });
    }
    assert.equal(result.ok, true, result.ok ? "" : result.error.message);
    if (!result.ok) return;
    assert.equal(result.value.mint, LAUNCHLAB_MINT);
    assertSafeSizeShape(result.value);
  });
});
