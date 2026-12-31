import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodeSellCursor,
  encodeHeartbeatCursor,
  encodeReadyCursor,
  encodeSellCursor,
  resumeCursorFromHeaders,
  sellIsAfterCursor,
} from "@/lib/wallet-watch/sell-cursor";
import {
  sellAlertText,
  sellFromParsedTx,
  SELL_ALERT_DISCLAIMER,
} from "@/lib/wallet-watch/sell-parse";
import { walletsFromUnknown } from "@/lib/wallet-watch/sells";

const MINT = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const WALLET = "ESkvUv54u9B8qCjdKQb8bN79pGqULf8fNQzm7aXCokWe";
const SUPPLY = BigInt("1000000000000");

describe("sell alert helpers", () => {
  it("round-trips ready, heartbeat, and sell cursors", () => {
    const ready = encodeReadyCursor(1798675200);
    const heartbeat = encodeHeartbeatCursor(1798675227);
    const sell = encodeSellCursor(1798675212, "5abcSellTx", "t9");
    assert.equal(decodeSellCursor(ready)?.kind, "ready");
    assert.equal(decodeSellCursor(heartbeat)?.kind, "heartbeat");
    assert.deepEqual(decodeSellCursor(sell), {
      kind: "sell",
      timestampUnix: 1798675212,
      txHash: "5abcSellTx",
      id: "t9",
      raw: sell,
    });
    assert.equal(decodeSellCursor("nope"), null);
  });

  it("lets Last-Event-ID win over the query cursor", () => {
    assert.equal(
      resumeCursorFromHeaders("v1:2:ready", "v1:1:ready"),
      "v1:2:ready",
    );
    assert.equal(resumeCursorFromHeaders(null, "v1:1:ready"), "v1:1:ready");
  });

  it("orders sells after ready and sell cursors", () => {
    const ready = decodeSellCursor(encodeReadyCursor(100))!;
    const sellCursor = decodeSellCursor(encodeSellCursor(120, "bbb", "t2"))!;
    assert.equal(
      sellIsAfterCursor({ timestampUnix: 101, txHash: "aaa", tradeId: "t1" }, ready),
      true,
    );
    assert.equal(
      sellIsAfterCursor({ timestampUnix: 100, txHash: "aaa", tradeId: "t1" }, ready),
      false,
    );
    assert.equal(
      sellIsAfterCursor({ timestampUnix: 120, txHash: "ccc", tradeId: "t3" }, sellCursor),
      true,
    );
    assert.equal(
      sellIsAfterCursor({ timestampUnix: 120, txHash: "bbb", tradeId: "t2" }, sellCursor),
      false,
    );
  });

  it("detects a SOL sell from token and native balance deltas", () => {
    const detected = sellFromParsedTx(
      {
        blockTime: 1798675212,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_000_000, 1],
          postBalances: [3_199_995_000, 1],
          preTokenBalances: [
            {
              owner: WALLET,
              mint: MINT,
              uiTokenAmount: { amount: "2000000", decimals: 6 },
            },
          ],
          postTokenBalances: [
            {
              owner: WALLET,
              mint: MINT,
              uiTokenAmount: { amount: "1000000", decimals: 6 },
            },
          ],
        },
        transaction: { message: { accountKeys: [WALLET, "Pool111"] } },
      },
      {
        wallet: WALLET,
        mint: MINT,
        txHash: "5abcSellTx",
        supplyAtoms: SUPPLY,
      },
    );
    assert.ok(detected);
    assert.equal(detected?.tokenAmount, "1");
    assert.equal(detected?.quoteAsset, "SOL");
    assert.equal(detected?.quoteAmount, "1.2");
    assert.equal(detected?.timestampUnix, 1798675212);
    assert.match(
      sellAlertText(detected!.tokenAmount, "FARTCOIN", detected!.quoteAmount, "SOL"),
      /Watched wallet sold 1 FARTCOIN for 1.2 SOL/,
    );
    assert.equal(
      SELL_ALERT_DISCLAIMER,
      "Alerts only. No wallet, no signing, no trading, no automated exits.",
    );
  });

  it("ignores buys, transfers, and failed transactions", () => {
    const buy = sellFromParsedTx(
      {
        blockTime: 10,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [3_000_000_000],
          postBalances: [1_000_000_000],
          preTokenBalances: [
            { owner: WALLET, mint: MINT, uiTokenAmount: { amount: "0", decimals: 6 } },
          ],
          postTokenBalances: [
            { owner: WALLET, mint: MINT, uiTokenAmount: { amount: "1000000", decimals: 6 } },
          ],
        },
        transaction: { message: { accountKeys: [WALLET] } },
      },
      { wallet: WALLET, mint: MINT, txHash: "buy", supplyAtoms: SUPPLY },
    );
    assert.equal(buy, null);

    const transfer = sellFromParsedTx(
      {
        blockTime: 11,
        meta: {
          err: null,
          fee: 5000,
          preBalances: [2_000_000_000],
          postBalances: [1_999_995_000],
          preTokenBalances: [
            { owner: WALLET, mint: MINT, uiTokenAmount: { amount: "2000000", decimals: 6 } },
          ],
          postTokenBalances: [
            { owner: WALLET, mint: MINT, uiTokenAmount: { amount: "1000000", decimals: 6 } },
          ],
        },
        transaction: { message: { accountKeys: [WALLET] } },
      },
      { wallet: WALLET, mint: MINT, txHash: "xfer", supplyAtoms: SUPPLY },
    );
    assert.equal(transfer, null);

    const failed = sellFromParsedTx(
      {
        blockTime: 12,
        meta: { err: { InstructionError: [0, "Custom"] } },
        transaction: { message: { accountKeys: [WALLET] } },
      },
      { wallet: WALLET, mint: MINT, txHash: "fail", supplyAtoms: SUPPLY },
    );
    assert.equal(failed, null);
  });

  it("rejects an empty or oversized wallet list", () => {
    assert.equal(walletsFromUnknown([]).ok, false);
    assert.equal(walletsFromUnknown(Array.from({ length: 26 }, () => WALLET)).ok, false);
    const ok = walletsFromUnknown(`${WALLET},${WALLET}`);
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.deepEqual(ok.value, [WALLET]);
    }
  });
});
