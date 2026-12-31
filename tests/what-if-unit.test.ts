import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OPTIONS, POST } from "../src/app/v1/what-if/route";
import {
  constantProductSell,
  percentMoveBps,
  projectCandles,
  shareOfBag,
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
});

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
