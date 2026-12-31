import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { swapFromParsedTx } from "@/lib/live-token/curve-swaps";
import { bucketTradesToCandles } from "@/lib/live-token/trade-candles";

const MINT = "8HzL8naU9BFzFxmHfZ9o3oQH8d82pT9hKpHuNqYKpump";
const CURVE = "6rRrCwBWwRnzkBUnswoohTXUZU5WDrTSy2dG8Hvx586V";
const SOL = "So11111111111111111111111111111111111111112";

describe("curve candle helpers", () => {
  it("buckets real trade prints into OHLC candles", () => {
    const candles = bucketTradesToCandles(
      [
        { t: 1_000, price: 0.2, volumeQuote: 1 },
        { t: 1_010, price: 0.5, volumeQuote: 2 },
        { t: 1_020, price: 0.1, volumeQuote: 3 },
        { t: 1_400, price: 0.4, volumeQuote: 4 },
      ],
      300,
      10,
    );
    assert.equal(candles.length, 2);
    assert.equal(candles[0]?.t, 900);
    assert.equal(Number(candles[0]?.open), 0.2);
    assert.equal(Number(candles[0]?.high), 0.5);
    assert.equal(Number(candles[0]?.low), 0.1);
    assert.equal(Number(candles[0]?.close), 0.1);
    assert.equal(Number(candles[0]?.volumeQuote), 6);
    assert.equal(candles[1]?.t, 1200);
    assert.equal(Number(candles[1]?.close), 0.4);
  });

  it("reads a pump.fun curve buy from token and SOL deltas", () => {
    const trade = swapFromParsedTx(
      {
        blockTime: 1_700_000_000,
        transaction: {
          message: {
            accountKeys: ["Trader1111111111111111111111111111111111111", CURVE],
          },
        },
        meta: {
          err: null,
          preBalances: [5_000_000_000, 10_000_000_000],
          postBalances: [4_000_000_000, 11_000_000_000],
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: MINT,
              owner: CURVE,
              uiTokenAmount: { amount: "2000000000", decimals: 6 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: MINT,
              owner: CURVE,
              uiTokenAmount: { amount: "1000000000", decimals: 6 },
            },
          ],
        },
      },
      { mint: MINT, pool: CURVE, quoteMint: SOL },
    );
    assert.ok(trade);
    assert.equal(trade?.t, 1_700_000_000);
    assert.equal(trade?.volumeQuote, 1);
    assert.equal(trade?.price, 0.001);
  });

  it("reads a DBC vault swap and ignores a no-op curve touch", () => {
    const vaultTrade = swapFromParsedTx(
      {
        blockTime: 50,
        transaction: {
          message: {
            accountKeys: ["Trader", "BaseVault", "QuoteVault"],
          },
        },
        meta: {
          err: null,
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: MINT,
              owner: "Authority",
              uiTokenAmount: { amount: "5000000", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: SOL,
              owner: "Authority",
              uiTokenAmount: { amount: "2000000000", decimals: 9 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: MINT,
              owner: "Authority",
              uiTokenAmount: { amount: "4000000", decimals: 6 },
            },
            {
              accountIndex: 2,
              mint: SOL,
              owner: "Authority",
              uiTokenAmount: { amount: "2500000000", decimals: 9 },
            },
          ],
        },
      },
      {
        mint: MINT,
        pool: "DbcPool",
        quoteMint: SOL,
        baseVault: "BaseVault",
        quoteVault: "QuoteVault",
      },
    );
    assert.ok(vaultTrade);
    assert.equal(vaultTrade?.volumeQuote, 0.5);
    assert.equal(vaultTrade?.price, 0.5);

    const spam = swapFromParsedTx(
      {
        blockTime: 51,
        transaction: { message: { accountKeys: ["Bot", CURVE] } },
        meta: {
          err: null,
          preBalances: [1, 10_000_000_000],
          postBalances: [1, 10_000_000_000],
          preTokenBalances: [
            {
              accountIndex: 1,
              mint: MINT,
              owner: CURVE,
              uiTokenAmount: { amount: "1000", decimals: 6 },
            },
          ],
          postTokenBalances: [
            {
              accountIndex: 1,
              mint: MINT,
              owner: CURVE,
              uiTokenAmount: { amount: "1000", decimals: 6 },
            },
          ],
        },
      },
      { mint: MINT, pool: CURVE, quoteMint: SOL },
    );
    assert.equal(spam, null);
  });
});
