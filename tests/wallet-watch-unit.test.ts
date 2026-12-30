import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeCursor, encodeCursor, isAfterCursor } from "@/lib/market-tape/cursor";
import { parseGeckoTrade, sortTape } from "@/lib/market-tape/parse";
import { documentedEffectDefaults, measureTradeEffects } from "@/lib/wallet-watch/effects";
import { explainTrade } from "@/lib/wallet-watch/explain";
import { reconstructRemainingBags } from "@/lib/wallet-watch/remaining";
import { computeWalletFlow } from "@/lib/token-analytics/pnl";
import type { TapeTrade } from "@/lib/market-tape/types";

const MINT = "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS";
const SUPPLY = "1000000";

function trade(
  partial: Partial<TapeTrade> & Pick<TapeTrade, "id" | "side" | "timestampUnix">,
): TapeTrade {
  return {
    txHash: partial.txHash ?? partial.id,
    wallet: partial.wallet ?? "Wallet1111111111111111111111111111111111111",
    blockNumber: partial.blockNumber ?? partial.timestampUnix,
    txIndex: partial.txIndex ?? 0,
    poolAddress: partial.poolAddress ?? "Pool111111111111111111111111111111111111111",
    tokenAmount: partial.tokenAmount ?? "1000",
    quoteAmount: partial.quoteAmount ?? "1",
    priceQuote: partial.priceQuote ?? "0.001",
    volumeUsd: partial.volumeUsd ?? "100",
    ...partial,
  };
}

describe("wallet watch helpers", () => {
  it("parses a Gecko buy into token and quote size", () => {
    const parsed = parseGeckoTrade(
      {
        id: "solana_10_Tx111_4_100",
        attributes: {
          block_number: 10,
          block_timestamp: "2026-12-30T22:12:20Z",
          tx_hash: "Tx111",
          tx_from_address: "Buyer1111111111111111111111111111111111111",
          kind: "buy",
          from_token_address: "So11111111111111111111111111111111111111112",
          to_token_address: MINT,
          from_token_amount: "0.04",
          to_token_amount: "1000",
          price_to_in_currency_token: "0.00004",
        },
      },
      MINT,
      "Pool111",
    );
    assert.ok(parsed);
    assert.equal(parsed?.side, "buy");
    assert.equal(parsed?.tokenAmount, "1000");
    assert.equal(parsed?.quoteAmount, "0.04");
    assert.equal(parsed?.txIndex, 4);
    assert.equal(parsed?.wallet, "Buyer1111111111111111111111111111111111111");
  });

  it("uses the research-v5 windows and labels strength, dip, absorb, and cascade", () => {
    const defaults = documentedEffectDefaults();
    assert.equal(defaults.source, "research-v5");
    assert.equal(defaults.lookbackSeconds, 30);
    assert.equal(defaults.followOnWindowSeconds, 30);
    assert.equal(defaults.absorbHoldSeconds, 15);

    const strengthTape = sortTape([
      trade({ id: "a", side: "buy", timestampUnix: 1_000, priceQuote: "1.00", wallet: "w1", blockNumber: 10 }),
      trade({ id: "b", side: "buy", timestampUnix: 1_010, priceQuote: "1.04", wallet: "w2", blockNumber: 11 }),
      trade({ id: "c", side: "buy", timestampUnix: 1_020, priceQuote: "1.09", wallet: "w3", blockNumber: 12 }),
      trade({
        id: "sell-strength",
        side: "sell",
        timestampUnix: 1_025,
        priceQuote: "1.08",
        quoteAmount: "0.2",
        wallet: "watched",
        blockNumber: 13,
      }),
    ]);
    const strength = measureTradeEffects(
      strengthTape[3]!,
      strengthTape,
      defaults,
      SUPPLY,
      2_000,
    );
    assert.equal(strength.labels.includes("sold-into-strength"), true);
    assert.match(
      explainTrade(strengthTape[3]!, strength, 10, "0"),
      /sold into strength/,
    );

    const dipTape = sortTape([
      trade({ id: "d1", side: "sell", timestampUnix: 2_000, priceQuote: "1.00", wallet: "w1", blockNumber: 20 }),
      trade({ id: "d2", side: "sell", timestampUnix: 2_010, priceQuote: "0.95", wallet: "w2", blockNumber: 21 }),
      trade({ id: "d3", side: "sell", timestampUnix: 2_020, priceQuote: "0.90", wallet: "w3", blockNumber: 22 }),
      trade({
        id: "sell-dip",
        side: "sell",
        timestampUnix: 2_025,
        priceQuote: "0.89",
        quoteAmount: "0.2",
        wallet: "watched",
        blockNumber: 23,
      }),
    ]);
    const dip = measureTradeEffects(dipTape[3]!, dipTape, defaults, SUPPLY, 3_000);
    assert.equal(dip.labels.includes("sold-into-dip"), true);

    const absorbTape = sortTape([
      trade({ id: "e1", side: "sell", timestampUnix: 3_000, priceQuote: "1.00", quoteAmount: "0.4", wallet: "w1", blockNumber: 30 }),
      trade({ id: "e2", side: "sell", timestampUnix: 3_010, priceQuote: "0.95", quoteAmount: "0.4", wallet: "w2", blockNumber: 31 }),
      trade({ id: "e3", side: "sell", timestampUnix: 3_020, priceQuote: "0.90", quoteAmount: "0.4", wallet: "w3", blockNumber: 32 }),
      trade({
        id: "absorb",
        side: "buy",
        timestampUnix: 3_025,
        priceQuote: "0.91",
        quoteAmount: "0.8",
        tokenAmount: "3000",
        wallet: "watched",
        blockNumber: 33,
      }),
      trade({ id: "e4", side: "buy", timestampUnix: 3_035, priceQuote: "0.92", wallet: "w4", blockNumber: 34 }),
    ]);
    const absorb = measureTradeEffects(absorbTape[3]!, absorbTape, defaults, SUPPLY, 3_050);
    assert.equal(absorb.labels.includes("absorbed-dip"), true);
    assert.match(explainTrade(absorbTape[3]!, absorb, 30, "3000"), /absorbed a dip/);
    assert.match(explainTrade(absorbTape[3]!, absorb, 30, "3000"), /^Bought /);

    const cascadeTape = sortTape([
      trade({ id: "p", side: "buy", timestampUnix: 4_000, priceQuote: "1.00", wallet: "w0", blockNumber: 40 }),
      trade({
        id: "dump",
        side: "sell",
        timestampUnix: 4_010,
        priceQuote: "0.96",
        quoteAmount: "1.2",
        tokenAmount: "6000",
        wallet: "watched",
        blockNumber: 41,
      }),
      trade({ id: "f1", side: "sell", timestampUnix: 4_014, priceQuote: "0.94", quoteAmount: "0.4", wallet: "w1", blockNumber: 42 }),
      trade({ id: "f2", side: "sell", timestampUnix: 4_018, priceQuote: "0.92", quoteAmount: "0.4", wallet: "w2", blockNumber: 43 }),
      trade({ id: "f3", side: "sell", timestampUnix: 4_024, priceQuote: "0.90", quoteAmount: "0.5", wallet: "w3", blockNumber: 44 }),
    ]);
    const cascade = measureTradeEffects(cascadeTape[1]!, cascadeTape, defaults, SUPPLY, 4_050);
    assert.equal(cascade.labels.includes("triggered-cascade"), true);
    assert.equal(cascade.primaryLabel, "triggered-cascade");
  });

  it("keeps a pending reading while the post window is open", () => {
    const defaults = documentedEffectDefaults();
    const tape = sortTape([
      trade({ id: "a", side: "buy", timestampUnix: 100, priceQuote: "1", wallet: "other", blockNumber: 1 }),
      trade({
        id: "b",
        side: "buy",
        timestampUnix: 110,
        priceQuote: "1.01",
        wallet: "watched",
        blockNumber: 2,
      }),
    ]);
    const effects = measureTradeEffects(tape[1]!, tape, defaults, SUPPLY, 120);
    assert.equal(effects.pending, true);
    assert.match(explainTrade(tape[1]!, effects, 10, null), /pending/);
  });

  it("reconstructs remaining bag backward from the current bag", () => {
    const trades = [
      trade({ id: "buy", side: "buy", timestampUnix: 1, tokenAmount: "10" }),
      trade({ id: "sell", side: "sell", timestampUnix: 2, tokenAmount: "4" }),
    ];
    const remaining = reconstructRemainingBags("6", trades);
    assert.equal(remaining.get("sell")?.amount, "6");
    assert.equal(remaining.get("buy")?.amount, "10");
  });

  it("says when cost basis is unknown", () => {
    const unknown = computeWalletFlow(
      "w",
      [trade({ id: "s", side: "sell", timestampUnix: 1, tokenAmount: "5", quoteAmount: "1" })],
      "0",
      "0.2",
    );
    assert.equal(unknown.realizedPnlStatus, "cost-basis-unknown");
    assert.equal(unknown.realizedPnlQuote, null);
    assert.match(unknown.note ?? "", /Cost basis is unknown/);

    const known = computeWalletFlow(
      "w",
      [
        trade({ id: "b", side: "buy", timestampUnix: 1, tokenAmount: "10", quoteAmount: "2" }),
        trade({ id: "s", side: "sell", timestampUnix: 2, tokenAmount: "4", quoteAmount: "1.2" }),
      ],
      "6",
      "0.3",
    );
    assert.equal(known.realizedPnlStatus, "computed");
    assert.equal(known.realizedPnlQuote, "0.4");
    assert.equal(known.unrealizedPnlStatus, "computed");
    assert.equal(known.netQuoteFlow, "-0.8");
  });

  it("round-trips a poll cursor", () => {
    const encoded = encodeCursor({ timestampUnix: 50, txHash: "abc", id: "id-1" });
    const decoded = decodeCursor(encoded);
    assert.deepEqual(decoded, { timestampUnix: 50, txHash: "abc", id: "id-1" });
    assert.equal(
      isAfterCursor({ timestampUnix: 51, txHash: "aaa", id: "x" }, decoded!),
      true,
    );
    assert.equal(
      isAfterCursor({ timestampUnix: 50, txHash: "abc", id: "id-1" }, decoded!),
      false,
    );
  });
});
