import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SAMPLE_LIVE_MINT } from "@/lib/live-token/constants";
import { runWhatIf } from "@/lib/what-if/what-if";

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

function assertWhatIfShape(value: {
  mint: string;
  quoteMethod: string;
  before: { marketCapQuote: string; priceQuote: string };
  after: { marketCapQuote: string; priceQuote: string };
  percentMoveBps: number;
  quoteOut: string;
  candles: Array<{ source: string; close: string }>;
  engine: { fakeMoney: true; wallet: false; transactions: false };
}) {
  assert.equal(value.engine.fakeMoney, true);
  assert.equal(value.engine.wallet, false);
  assert.equal(value.engine.transactions, false);
  assert.ok(Number(value.before.priceQuote) > 0);
  assert.ok(Number(value.before.marketCapQuote) > 0);
  assert.ok(Number(value.quoteOut) > 0);
  assert.ok(value.candles.length > 0);
  assert.equal(value.candles[0].source, "projected");
  assert.ok(
    ["dbc", "damm-v2", "aggregator", "constant-product"].includes(
      value.quoteMethod,
    ),
  );
}

describe("what-if mainnet", () => {
  it("quotes a Meteora sample mint supply-share sell", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const result = await runWhatIf({
      address: SAMPLE_LIVE_MINT,
      preset: "supply-share",
      shareSoldBps: 10,
      candleCount: 4,
    });
    assert.equal(result.ok, true, result.ok ? "" : result.error.message);
    if (!result.ok) return;
    assert.equal(result.value.mint, SAMPLE_LIVE_MINT);
    assert.equal(result.value.inputKind, "mint");
    assert.ok(
      result.value.quoteMethod === "dbc" ||
        result.value.quoteMethod === "damm-v2",
    );
    assertWhatIfShape(result.value);
    assert.equal(result.value.candles.length, 4);
    assert.ok(result.value.percentMoveBps <= 0);
  });

  it("quotes a non-Meteora mint and labels aggregator or constant-product", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const result = await runWhatIf({
      address: FARTCOIN_MINT,
      preset: "supply-share",
      shareSoldBps: 10,
      candleCount: 4,
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.error.code}: ${result.error.message}`);
    if (!result.ok) return;
    assert.equal(result.value.mint, FARTCOIN_MINT);
    assert.equal(result.value.inputKind, "mint");
    assert.ok(
      result.value.quoteMethod === "aggregator" ||
        result.value.quoteMethod === "constant-product",
    );
    assertWhatIfShape(result.value);
    assert.equal(result.value.quoteAsset, "SOL");
    assert.ok(result.value.solOut);
  });

  it("accepts a non-Meteora pair and pins that pool", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const result = await runWhatIf({
      address: FARTCOIN_PAIR,
      preset: "supply-share",
      shareSoldBps: 5,
      candleCount: 3,
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.error.code}: ${result.error.message}`);
    if (!result.ok) return;
    assert.equal(result.value.mint, FARTCOIN_MINT);
    assert.equal(result.value.inputKind, "pair");
    assert.equal(result.value.poolAddress, FARTCOIN_PAIR);
    assertWhatIfShape(result.value);
  });
});
