import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OPTIONS, POST } from "../src/app/v1/safe-size/route";
import { parseSafeSizeRequest } from "@/lib/safe-size/safe-size";
import {
  constantProductBuy,
  constantProductSell,
  curveBuyLamports,
  exitSlippageBps,
  SEARCH_STEP_LAMPORTS,
  splitChunks,
} from "@/lib/safe-size/math";
import { createConstantProductSimulator } from "@/lib/safe-size/sim";
import { applyTop5Twap } from "@/lib/safe-size/twap";
import { sellableHolders } from "@/lib/live-token/exclusions";

describe("safe-size math", () => {
  it("buys and sells on a constant-product pool", () => {
    const bought = constantProductBuy({
      baseReserveAtoms: BigInt(1_000_000_000),
      quoteReserveAtoms: BigInt(10_000_000_000),
      amountInAtoms: BigInt(100_000_000),
      feeBps: 25,
    });
    assert.ok(bought);
    assert.ok(bought.amountOutAtoms > BigInt(0));
    const sold = constantProductSell({
      baseReserveAtoms: bought.baseAfter,
      quoteReserveAtoms: bought.quoteAfter,
      amountInAtoms: bought.amountOutAtoms,
      feeBps: 25,
    });
    assert.ok(sold);
    assert.ok(sold.amountOutAtoms > BigInt(0));
    assert.ok(sold.amountOutAtoms < BigInt(100_000_000));
  });

  it("reports a larger exit slippage for a larger dump", () => {
    const small = exitSlippageBps({
      tokensInAtoms: BigInt(1_000_000),
      quoteOutAtoms: BigInt(9_900_000),
      baseDecimals: 6,
      quoteDecimals: 9,
      preExitPrice: "10",
    });
    const large = exitSlippageBps({
      tokensInAtoms: BigInt(1_000_000),
      quoteOutAtoms: BigInt(9_000_000),
      baseDecimals: 6,
      quoteDecimals: 9,
      preExitPrice: "10",
    });
    assert.ok(small > 0);
    assert.ok(large > small);
  });

  it("splits a TWAP bag so the last chunk takes the remainder", () => {
    const chunks = splitChunks(BigInt(10), 3);
    assert.deepEqual(chunks, [BigInt(3), BigInt(3), BigInt(4)]);
    assert.equal(
      chunks.reduce((sum, value) => sum + value, BigInt(0)),
      BigInt(10),
    );
  });

  it("makes the post top-5 TWAP exit worse than the immediate exit", () => {
    const pool = createConstantProductSimulator({
      quoteMethod: "constant-product",
      quoteMint: "So11111111111111111111111111111111111111112",
      quoteDecimals: 9,
      baseDecimals: 6,
      baseReserveAtoms: BigInt(1_000_000_000_000),
      quoteReserveAtoms: BigInt(50_000_000_000),
      feeBps: 25,
    });
    const afterBuy = pool.clone();
    const bought = afterBuy.buyQuote(BigInt(1_000_000_000));
    assert.ok(bought);
    const nowPool = afterBuy.clone();
    const nowExit = nowPool.sellBase(bought.amountOutAtoms);
    assert.ok(nowExit);
    const nowSlippage = exitSlippageBps({
      tokensInAtoms: bought.amountOutAtoms,
      quoteOutAtoms: nowExit.amountOutAtoms,
      baseDecimals: 6,
      quoteDecimals: 9,
      preExitPrice: nowExit.priceBefore,
    });

    const twapPool = afterBuy.clone();
    const applied = applyTop5Twap({
      pool: twapPool,
      sellers: [
        { wallet: "A", bagAtoms: BigInt(40_000_000_000) },
        { wallet: "B", bagAtoms: BigInt(30_000_000_000) },
        { wallet: "C", bagAtoms: BigInt(20_000_000_000) },
        { wallet: "D", bagAtoms: BigInt(10_000_000_000) },
        { wallet: "E", bagAtoms: BigInt(5_000_000_000) },
      ],
      chunkCount: 5,
      organicBuyQuoteAtomsPerChunk: BigInt(0),
    });
    assert.equal(applied, true);
    const afterExit = twapPool.sellBase(bought.amountOutAtoms);
    assert.ok(afterExit);
    const afterSlippage = exitSlippageBps({
      tokensInAtoms: bought.amountOutAtoms,
      quoteOutAtoms: afterExit.amountOutAtoms,
      baseDecimals: 6,
      quoteDecimals: 9,
      preExitPrice: afterExit.priceBefore,
    });
    assert.ok(afterExit.amountOutAtoms < nowExit.amountOutAtoms);
    assert.ok(afterSlippage >= 0);
    assert.ok(nowSlippage >= 0);
  });

  it("keeps the curve sorted and includes the max buy", () => {
    const sizes = curveBuyLamports({
      curvePoints: 8,
      maxBuyLamports: BigInt(2_500_000_000),
      upperLamports: BigInt(10_000_000_000),
    });
    assert.ok(sizes.length >= 5);
    for (let i = 1; i < sizes.length; i += 1) {
      assert.ok(sizes[i] > sizes[i - 1]);
    }
    assert.ok(sizes.some((size) => size === BigInt(2_500_000_000)));
    assert.ok(sizes[0] >= SEARCH_STEP_LAMPORTS);
  });
});

describe("safe-size request validation", () => {
  it("rejects a missing address", () => {
    const parsed = parseSafeSizeRequest({});
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.error.code, "invalid-request");
    }
  });

  it("rejects an out-of-range slippage cap", () => {
    const parsed = parseSafeSizeRequest({
      address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
      maxExitSlippageBps: 9000,
    });
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.error.code, "invalid-request");
      assert.equal(parsed.error.field, "maxExitSlippageBps");
    }
  });

  it("applies contract defaults", () => {
    const parsed = parseSafeSizeRequest({
      address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.ok, true);
    if (!parsed.ok || !("durationMinutes" in parsed.value)) return;
    assert.equal(parsed.value.maxExitSlippageBps, 500);
    assert.equal(parsed.value.durationMinutes, 10);
    assert.equal(parsed.value.chunkCount, 5);
    assert.equal(parsed.value.absorbOrganicBuys, false);
    assert.equal(parsed.value.curvePoints, 12);
  });

  it("returns the JSON envelope and CORS for a Chrome extension preflight", async () => {
    const missing = await POST(
      new Request("http://localhost/v1/safe-size", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
        },
        body: "not-json",
      }),
    );
    assert.equal(missing.status, 400);
    const missingBody = (await missing.json()) as {
      ok: boolean;
      error: { code: string };
    };
    assert.equal(missingBody.ok, false);
    assert.equal(missingBody.error.code, "invalid-request");
    assert.equal(
      missing.headers.get("access-control-allow-origin"),
      "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
    );

    const preflight = await OPTIONS(
      new Request("http://localhost/v1/safe-size", {
        method: "OPTIONS",
        headers: {
          origin: "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef",
        },
      }),
    );
    assert.equal(preflight.status, 204);
  });
});

describe("safe-size top-5 exclusions", () => {
  it("skips wallets marked excludedFromSellImpact", () => {
    const holders = [
      {
        owner: "Pool111111111111111111111111111111111111111",
        amount: "900",
        supplyShareBps: 9000,
        isPoolInventory: true,
        excludedFromSellImpact: true,
      },
      {
        owner: "Cex1111111111111111111111111111111111111111",
        amount: "50",
        supplyShareBps: 500,
        isPoolInventory: false,
        excludedFromSellImpact: true,
      },
      {
        owner: "User111111111111111111111111111111111111111",
        amount: "20",
        supplyShareBps: 200,
        isPoolInventory: false,
        excludedFromSellImpact: false,
      },
    ];
    assert.deepEqual(
      sellableHolders(holders).map((row) => row.owner),
      ["User111111111111111111111111111111111111111"],
    );
  });
});
