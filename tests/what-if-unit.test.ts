import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OPTIONS, POST } from "../src/app/v1/what-if/route";
import {
  constantProductBuy,
  constantProductSell,
  percentMoveBps,
  priceFromReserves,
  projectCandles,
  projectTwapCandles,
  shareOfBag,
  splitSoldAtoms,
} from "@/lib/what-if/math";
import { runWhatIf } from "@/lib/what-if/what-if";

describe("what-if math", () => {
  it("sells a constant-product bag and moves price down", () => {
    const sold = constantProductSell({
      baseReserveAtoms: BigInt(1_000_000_000),
      quoteReserveAtoms: BigInt(10_000_000_000),
      amountInAtoms: BigInt(10_000_000),
      feeBps: 25,
    });
    assert.ok(sold);
    assert.ok(sold.amountOutAtoms > BigInt(0));
    assert.ok(sold.quoteAfter < BigInt(10_000_000_000));
    assert.equal(sold.baseAfter, BigInt(1_010_000_000));
  });

  it("computes bag share and market-cap move in bps", () => {
    assert.equal(shareOfBag(BigInt(1_000_000), 2500), BigInt(250_000));
    assert.equal(percentMoveBps("100", "90"), -1000);
  });

  it("projects a mechanical candle path from before to after", () => {
    const candles = projectCandles({
      priceBefore: "0.00001250",
      priceAfter: "0.00001110",
      quoteOut: "268.4",
      candleCount: 4,
      startUnix: 1_798_675_200,
    });
    assert.equal(candles.length, 4);
    assert.equal(candles[0].open, "0.00001250");
    assert.equal(candles[0].volumeQuote, "268.4");
    assert.equal(candles[0].source, "projected");
    assert.equal(Number(candles[3].close), 0.00001110);
    assert.equal(candles[1].volumeQuote, "0");
  });

  it("splits a TWAP bag so the last chunk sells the remainder", () => {
    const chunks = splitSoldAtoms(BigInt(10_000), 3);
    assert.deepEqual(chunks, [BigInt(3333), BigInt(3333), BigInt(3334)]);
    assert.equal(
      chunks.reduce((sum, row) => sum + row, BigInt(0)),
      BigInt(10_000),
    );
  });

  it("walks a thin pool down across TWAP chunks and lets buys recover a deep pool", () => {
    const thin = walkPool({
      base: BigInt(1_000_000_000),
      quote: BigInt(20_000_000),
      chunks: splitSoldAtoms(BigInt(80_000_000), 4),
      organicBuy: BigInt(0),
    });
    const deep = walkPool({
      base: BigInt(1_000_000_000_000),
      quote: BigInt(50_000_000_000),
      chunks: splitSoldAtoms(BigInt(80_000_000), 4),
      organicBuy: BigInt(400_000_000),
    });
    assert.ok(Number(thin.prices.at(-1)) < Number(thin.prices[0]));
    assert.ok(
      Number(thin.prices[1]) < Number(thin.prices[0]),
      "thin TWAP should step down after the first chunk",
    );
    const thinDrop =
      (Number(thin.prices[0]) - Number(thin.prices.at(-1))) /
      Number(thin.prices[0]);
    const deepDrop =
      (Number(deep.prices[0]) - Number(deep.prices.at(-1))) /
      Number(deep.prices[0]);
    assert.ok(deepDrop < thinDrop);
    assert.ok(Number(deep.prices.at(-1)) > Number(thin.prices.at(-1)));
  });

  it("moves a partial path less than the instant full-bag path", () => {
    const full = constantProductSell({
      baseReserveAtoms: BigInt(1_000_000_000),
      quoteReserveAtoms: BigInt(10_000_000_000),
      amountInAtoms: BigInt(50_000_000),
      feeBps: 25,
    });
    const partial = constantProductSell({
      baseReserveAtoms: BigInt(1_000_000_000),
      quoteReserveAtoms: BigInt(10_000_000_000),
      amountInAtoms: BigInt(12_500_000),
      feeBps: 25,
    });
    assert.ok(full && partial);
    const before = priceFromReserves(
      BigInt(10_000_000_000),
      BigInt(1_000_000_000),
      9,
      6,
    );
    const fullAfter = priceFromReserves(full.quoteAfter, full.baseAfter, 9, 6);
    const partialAfter = priceFromReserves(
      partial.quoteAfter,
      partial.baseAfter,
      9,
      6,
    );
    assert.ok(Number(partialAfter) > Number(fullAfter));
    assert.ok(Number(partialAfter) < Number(before));
  });

  it("projects a TWAP candle path that follows chunk closes", () => {
    const candles = projectTwapCandles({
      priceBefore: "0.00001250",
      chunkPrices: ["0.00001240", "0.00001230", "0.00001220", "0.00001210"],
      chunkVolumes: ["10", "10", "10", "10"],
      candleCount: 4,
      startUnix: 1_798_675_200,
      durationMinutes: 8,
    });
    assert.equal(candles.length, 4);
    assert.equal(candles[0].open, "0.00001250");
    assert.equal(Number(candles[3].close), 0.00001210);
    assert.equal(candles[0].source, "projected");
    assert.ok(Number(candles[0].close) > Number(candles[3].close));
  });
});

function walkPool(params: {
  base: bigint;
  quote: bigint;
  chunks: bigint[];
  organicBuy: bigint;
}): { prices: string[] } {
  let base = params.base;
  let quote = params.quote;
  const prices = [priceFromReserves(quote, base, 9, 6)];
  for (const sold of params.chunks) {
    const fill = constantProductSell({
      baseReserveAtoms: base,
      quoteReserveAtoms: quote,
      amountInAtoms: sold,
      feeBps: 25,
    });
    assert.ok(fill);
    base = fill.baseAfter;
    quote = fill.quoteAfter;
    if (params.organicBuy > BigInt(0)) {
      const bought = constantProductBuy({
        baseReserveAtoms: base,
        quoteReserveAtoms: quote,
        amountInAtoms: params.organicBuy,
        feeBps: 25,
      });
      assert.ok(bought);
      base = bought.baseAfter;
      quote = bought.quoteAfter;
    }
    prices.push(priceFromReserves(quote, base, 9, 6));
  }
  return { prices };
}

describe("what-if request validation", () => {
  it("rejects a missing seller selection", async () => {
    const result = await runWhatIf({
      address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
      shareSoldBps: 10000,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, "invalid-request");
    }
  });

  it("rejects wallets and a preset together", async () => {
    const result = await runWhatIf({
      address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
      wallets: ["ESkvUv54u9B8qCjdKQb8bN79pGqULf8fNQzm7aXCokWe"],
      preset: "supply-share",
      shareSoldBps: 100,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, "invalid-request");
    }
  });

  it("rejects an unknown mode", async () => {
    const result = await runWhatIf({
      address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
      preset: "supply-share",
      shareSoldBps: 100,
      mode: "drip",
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, "invalid-request");
      assert.equal(result.error.field, "mode");
      assert.equal(result.error.message, "mode must be instant, twap, or partial.");
    }
  });

  it("rejects TWAP chunk counts outside 2 to 24", async () => {
    const result = await runWhatIf({
      address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
      preset: "supply-share",
      shareSoldBps: 100,
      mode: "twap",
      chunkCount: 1,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, "invalid-request");
      assert.equal(result.error.field, "chunkCount");
    }
  });

  it("lets partialShareBps win over shareSoldBps", async () => {
    const result = await runWhatIf({
      address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
      preset: "supply-share",
      shareSoldBps: 10000,
      mode: "partial",
      partialShareBps: 0,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, "invalid-request");
      assert.equal(result.error.field, "partialShareBps");
    }
  });

  it("returns the JSON envelope and CORS for a Chrome extension preflight", async () => {
    const missing = await POST(
      new Request("http://localhost/v1/what-if", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
        },
        body: JSON.stringify({}),
      }),
    );
    assert.equal(missing.status, 400);
    assert.equal(
      missing.headers.get("access-control-allow-origin"),
      "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
    );
    const body = await missing.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "invalid-request");

    const preflight = await OPTIONS(
      new Request("http://localhost/v1/what-if", {
        method: "OPTIONS",
        headers: {
          origin: "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
          "access-control-request-method": "POST",
        },
      }),
    );
    assert.equal(preflight.status, 204);
    assert.equal(
      preflight.headers.get("access-control-allow-origin"),
      "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
    );
  });
});
