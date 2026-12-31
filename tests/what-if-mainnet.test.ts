import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SAMPLE_LIVE_MINT,
  SAMPLE_MIGRATED_MINT,
} from "@/lib/live-token/constants";
import { runWhatIf } from "@/lib/what-if/what-if";

const FARTCOIN_MINT = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const FARTCOIN_PAIR = "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw";
const PREBOND_PUMP = "8HzL8naU9BFzFxmHfZ9o3oQH8d82pT9hKpHuNqYKpump";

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

  it("keeps the omitted-mode instant body free of scenario fields", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const result = await runWhatIf({
      address: FARTCOIN_MINT,
      preset: "supply-share",
      shareSoldBps: 5,
      candleCount: 3,
    });
    assert.equal(result.ok, true, result.ok ? "" : result.error.message);
    if (!result.ok) return;
    assert.equal("mode" in result.value, false);
    assert.equal("candlePaths" in result.value, false);
    assert.equal("chunks" in result.value, false);
  });
});

const LIVE_COINS = [
  {
    name: "pump pre-bond",
    address: PREBOND_PUMP,
    venue: "pump",
  },
  {
    name: "migrated Meteora",
    address: SAMPLE_MIGRATED_MINT,
    venue: "migrated",
  },
  {
    name: "Meteora DBC",
    address: SAMPLE_LIVE_MINT,
    venue: "meteora",
  },
  {
    name: "Raydium pair",
    address: FARTCOIN_PAIR,
    venue: "raydium",
  },
] as const;

describe("what-if sell scenarios mainnet", () => {
  for (const coin of LIVE_COINS) {
    it(`runs TWAP and partial sells on ${coin.name}`, async (t) => {
      if (!(await networkAvailable())) {
        t.skip("mainnet RPC is unreachable");
        return;
      }
      const twap = await runWhatIf({
        address: coin.address,
        preset: "supply-share",
        shareSoldBps: 8,
        mode: "twap",
        durationMinutes: 8,
        chunkCount: 4,
        absorbOrganicBuys: true,
        candleCount: 4,
      });
      assert.equal(
        twap.ok,
        true,
        twap.ok ? "" : `${twap.error.code}: ${twap.error.message}`,
      );
      if (!twap.ok) return;
      assert.equal(twap.value.mode, "twap");
      assert.equal(twap.value.chunkCount, 4);
      assert.equal(twap.value.chunks?.length, 4);
      assert.ok(twap.value.candlePaths);
      assert.equal(twap.value.candles.length, 4);
      assert.ok(twap.value.organicBuyAbsorption);
      assertWhatIfShape(twap.value);
      const sold = (twap.value.chunks ?? []).reduce(
        (sum, chunk) => sum + Number(chunk.soldAmount),
        0,
      );
      assert.ok(sold > 0);

      const partial = await runWhatIf({
        address: coin.address,
        preset: "supply-share",
        mode: "partial",
        partialShareBps: 4,
        candleCount: 4,
      });
      assert.equal(
        partial.ok,
        true,
        partial.ok ? "" : `${partial.error.code}: ${partial.error.message}`,
      );
      if (!partial.ok) return;
      assert.equal(partial.value.mode, "partial");
      assert.equal(partial.value.partialShareBps, 4);
      assert.equal(partial.value.shareSoldBps, 4);
      assert.ok(partial.value.candlePaths);
      const instantMove = Math.abs(
        Number(partial.value.candlePaths?.instant.at(-1)?.close) -
          Number(partial.value.before.priceQuote),
      );
      const partialMove = Math.abs(
        Number(partial.value.candles.at(-1)?.close) -
          Number(partial.value.before.priceQuote),
      );
      assert.ok(
        partialMove <= instantMove + 1e-18,
        `${coin.name} partial move ${partialMove} should not exceed instant ${instantMove}`,
      );
    });
  }
});
