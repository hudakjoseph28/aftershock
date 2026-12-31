import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { loadWalletAnalytics } from "@/lib/wallet-analytics/analytics";
import { explainAnalyticsTrade } from "@/lib/wallet-analytics/explain";
import { largeSells, traceSellFlow } from "@/lib/wallet-analytics/flow";
import {
  fetchHeliusAddressTransactions,
  heliusAddressTransactionsUrl,
  heliusConfigured,
  redactSecrets,
} from "@/lib/wallet-analytics/helius";
import { suspectedLinksForWallet } from "@/lib/wallet-analytics/links";
import { normalizeWalletAnalyticsRequest } from "@/lib/wallet-analytics/request";
import {
  solTransfersFromHeliusTx,
  solTransfersFromParsedTx,
} from "@/lib/wallet-analytics/transfers";
import type {
  AnalyticsMarket,
  HistoryClient,
  SolTransfer,
} from "@/lib/wallet-analytics/types";
import type { TapeTrade } from "@/lib/market-tape/types";

const MINT = "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const PAIR = "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw";
const SELLER = "ESkvUv54u9B8qCjdKQb8bN79pGqULf8fNQzm7aXCokWe";
const RECIPIENT = "Recipient11111111111111111111111111111111";
const LINKED = "Linked11111111111111111111111111111111111";
const FUNDER = "Funder111111111111111111111111111111111";
const HOP2 = "HopTwo11111111111111111111111111111111111";

function trade(
  partial: Partial<TapeTrade> & Pick<TapeTrade, "id" | "side" | "timestampUnix" | "wallet">,
): TapeTrade {
  return {
    txHash: partial.txHash ?? partial.id,
    blockNumber: partial.blockNumber ?? partial.timestampUnix,
    txIndex: partial.txIndex ?? 0,
    poolAddress: partial.poolAddress ?? PAIR,
    tokenAmount: partial.tokenAmount ?? "1000000",
    quoteAmount: partial.quoteAmount ?? "12.4",
    priceQuote: partial.priceQuote ?? "0.0000124",
    ...partial,
  };
}

function market(partial: Partial<AnalyticsMarket> = {}): AnalyticsMarket {
  return {
    inputAddress: MINT,
    inputKind: "mint",
    mint: MINT,
    poolAddress: PAIR,
    symbol: "FARTCOIN",
    decimals: 6,
    supplyAtoms: BigInt(1_000_000_000_000_000),
    holders: [
      {
        owner: SELLER,
        amount: "25000000",
        supplyShareBps: 250,
        isPoolInventory: false,
      },
    ],
    holdersFreshness: { status: "ok", fetchedAtUnix: 1 },
    tapeMarket: {
      pastedAddress: MINT,
      inputAddress: MINT,
      inputKind: "mint",
      mint: MINT,
      activePoolAddress: PAIR,
      activeVenue: "dbc",
      migrated: false,
      quoteMint: "So11111111111111111111111111111111111111112",
      dex: "unknown",
      quoteMethod: "aggregator",
      sources: ["rpc"],
      pools: [],
    },
    ...partial,
  };
}

function historyStub(options: {
  heliusUsed?: boolean;
  transfers?: Record<string, SolTransfer[]>;
  funding?: Record<string, string>;
  status?: "complete" | "partial" | "unknown";
}): HistoryClient {
  return {
    heliusUsed: options.heliusUsed ?? false,
    async listTransfersAfter(wallet, afterUnix) {
      const transfers = (options.transfers?.[wallet] ?? []).filter(
        (row) => row.timestampUnix >= afterUnix,
      );
      return { transfers, status: options.status ?? "complete" };
    },
    async firstFunding(wallet) {
      const funder = options.funding?.[wallet] ?? null;
      return {
        wallet,
        funder,
        txHash: funder ? `fund-${wallet}` : null,
        solAmount: funder ? "1" : null,
        status: funder ? "known" : "unknown",
      };
    },
  };
}

const originalHelius = process.env.HELIUS_API_KEY;

afterEach(() => {
  if (originalHelius === undefined) {
    delete process.env.HELIUS_API_KEY;
  } else {
    process.env.HELIUS_API_KEY = originalHelius;
  }
});

describe("wallet analytics helpers", () => {
  it("explains buys and sells in plain English", () => {
    assert.equal(
      explainAnalyticsTrade("sell", "1000000", "12.4", "FARTCOIN"),
      "Sold 1000000 FARTCOIN for 12.4 SOL.",
    );
    assert.equal(
      explainAnalyticsTrade("buy", "800000", "9.1", "FARTCOIN"),
      "Bought 800000 FARTCOIN for 9.1 SOL.",
    );
  });

  it("rejects a missing address and caps hopLimit at 2", () => {
    const missing = normalizeWalletAnalyticsRequest({});
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.error.code, "invalid-request");
      assert.equal(missing.error.field, "address");
    }
    const hops = normalizeWalletAnalyticsRequest({
      address: MINT,
      hopLimit: 3,
    });
    assert.equal(hops.ok, false);
    const ok = normalizeWalletAnalyticsRequest({
      address: PAIR,
      tradeLimit: 20,
      largeSellSol: "1",
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.value.hopLimit, 2);
      assert.equal(ok.value.largeSellSol, 1);
      assert.equal(ok.value.wallets, null);
    }
  });

  it("parses system SOL transfers from a parsed transaction", () => {
    const transfers = solTransfersFromParsedTx(
      {
        blockTime: 100,
        transaction: {
          message: {
            instructions: [
              {
                program: "system",
                parsed: {
                  type: "transfer",
                  info: {
                    source: SELLER,
                    destination: RECIPIENT,
                    lamports: 12_400_000_000,
                  },
                },
              },
            ],
          },
        },
        meta: { innerInstructions: [] },
      },
      "5def",
    );
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0]?.from, SELLER);
    assert.equal(transfers[0]?.to, RECIPIENT);
    assert.equal(transfers[0]?.solAmount, "12.4");
    assert.equal(transfers[0]?.txHash, "5def");
  });

  it("parses Helius native transfers without needing a key in the payload", () => {
    const transfers = solTransfersFromHeliusTx({
      signature: "5heli",
      timestamp: 200,
      nativeTransfers: [
        {
          fromUserAccount: RECIPIENT,
          toUserAccount: HOP2,
          amount: 5_000_000_000,
        },
      ],
    });
    assert.equal(transfers[0]?.solAmount, "5");
    assert.equal(transfers[0]?.to, HOP2);
  });

  it("traces two hops and flags a linked buyback with evidence", async () => {
    const sell = trade({
      id: "sell-1",
      txHash: "5abc",
      side: "sell",
      timestampUnix: 1_000,
      wallet: SELLER,
      quoteAmount: "12.4",
    });
    const tape = [
      sell,
      trade({
        id: "buy-back",
        txHash: "5ghi",
        side: "buy",
        timestampUnix: 1_050,
        wallet: LINKED,
        tokenAmount: "800000",
        quoteAmount: "9.1",
      }),
    ];
    const flow = await traceSellFlow({
      seller: SELLER,
      sell,
      hopLimit: 2,
      tape,
      linkedWallets: new Set([LINKED]),
      history: historyStub({
        transfers: {
          [SELLER]: [
            {
              from: SELLER,
              to: RECIPIENT,
              solAmount: "12.4",
              txHash: "5def",
              timestampUnix: 1_010,
            },
          ],
          [RECIPIENT]: [
            {
              from: RECIPIENT,
              to: HOP2,
              solAmount: "12.4",
              txHash: "5hop2",
              timestampUnix: 1_020,
            },
          ],
        },
      }),
    });
    assert.equal(flow.traceStatus, "complete");
    assert.equal(flow.hops.length, 2);
    assert.equal(flow.hops[0]?.hop, 1);
    assert.equal(flow.hops[1]?.to, HOP2);
    assert.equal(flow.recipientBoughtBack, false);
    assert.equal(flow.linkedWalletBoughtBack, true);
    assert.equal(flow.buybackEvidence[0]?.wallet, LINKED);

    const links = suspectedLinksForWallet({
      wallet: SELLER,
      symbol: "FARTCOIN",
      flows: [flow],
      tape,
      funding: new Map([
        [
          SELLER,
          {
            wallet: SELLER,
            funder: FUNDER,
            txHash: "fund-a",
            solAmount: "1",
            status: "known",
          },
        ],
        [
          LINKED,
          {
            wallet: LINKED,
            funder: FUNDER,
            txHash: "fund-b",
            solAmount: "1",
            status: "known",
          },
        ],
      ]),
      peerWallets: [SELLER, LINKED, RECIPIENT, HOP2],
    });
    assert.ok(links.every((row) => row.evidence.length > 0));
    assert.ok(links.some((row) => row.reason === "funded-by-same-source"));
    assert.ok(links.some((row) => row.wallet === RECIPIENT));
    assert.ok(links.some((row) => row.reason === "bought-back-after-sell"));
  });

  it("returns unknown buyback flags when the SOL trace cannot be read", async () => {
    const sell = trade({
      id: "sell-unknown",
      side: "sell",
      timestampUnix: 50,
      wallet: SELLER,
    });
    const flow = await traceSellFlow({
      seller: SELLER,
      sell,
      hopLimit: 2,
      tape: [sell],
      linkedWallets: new Set(),
      history: historyStub({ status: "unknown" }),
    });
    assert.equal(flow.traceStatus, "unknown");
    assert.equal(flow.recipientBoughtBack, null);
    assert.equal(flow.linkedWalletBoughtBack, null);
  });

  it("only traces sells at or above largeSellSol", () => {
    const sells = largeSells(
      [
        trade({
          id: "small",
          side: "sell",
          timestampUnix: 1,
          wallet: SELLER,
          quoteAmount: "0.4",
        }),
        trade({
          id: "large",
          side: "sell",
          timestampUnix: 2,
          wallet: SELLER,
          quoteAmount: "1.2",
        }),
      ],
      1,
    );
    assert.equal(sells.length, 1);
    assert.equal(sells[0]?.id, "large");
  });

  it("loads analytics for a pair paste using injected market and tape", async () => {
    delete process.env.HELIUS_API_KEY;
    const result = await loadWalletAnalytics(
      {
        address: PAIR,
        wallets: [SELLER],
        tradeLimit: 20,
        largeSellSol: "1",
        hopLimit: 2,
      },
      {
        loadMarket: async () => ({
          ok: true,
          value: market({ inputAddress: PAIR, inputKind: "pair" }),
        }),
        loadTape: async () => ({
          trades: [
            trade({
              id: "t1",
              txHash: "5abc",
              side: "sell",
              timestampUnix: 1_000,
              wallet: SELLER,
            }),
          ],
          poolAddresses: [PAIR],
          freshness: { status: "ok", fetchedAtUnix: 1 },
        }),
        history: historyStub({
          transfers: {
            [SELLER]: [
              {
                from: SELLER,
                to: RECIPIENT,
                solAmount: "12.4",
                txHash: "5def",
                timestampUnix: 1_010,
              },
            ],
          },
        }),
      },
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.mint, MINT);
    assert.equal(result.value.inputKind, "pair");
    assert.equal(result.value.poolAddress, PAIR);
    assert.equal(result.value.heliusUsed, false);
    assert.equal(
      result.value.wallets[0]?.trades[0]?.explanation,
      "Sold 1000000 FARTCOIN for 12.4 SOL.",
    );
    assert.equal(result.value.wallets[0]?.solFlows[0]?.hops[0]?.to, RECIPIENT);
    const dumped = JSON.stringify(result);
    assert.equal(dumped.includes("api-key"), false);
  });

  it("uses top holders when wallets are omitted and fails if holders are unknown", async () => {
    const unknown = await loadWalletAnalytics(
      { address: MINT },
      {
        loadMarket: async () => ({
          ok: true,
          value: market({
            holders: [],
            holdersFreshness: {
              status: "unknown",
              fetchedAtUnix: null,
              reason: "Holder snapshot failed.",
            },
          }),
        }),
        loadTape: async () => ({
          trades: [],
          poolAddresses: [PAIR],
          freshness: { status: "unknown", fetchedAtUnix: null },
        }),
        history: historyStub({}),
      },
    );
    assert.equal(unknown.ok, false);
    if (!unknown.ok) {
      assert.equal(unknown.error.code, "holders-unavailable");
    }

    const filled = await loadWalletAnalytics(
      { address: MINT },
      {
        loadMarket: async () => ({ ok: true, value: market() }),
        loadTape: async () => ({
          trades: [
            trade({
              id: "t1",
              side: "buy",
              timestampUnix: 10,
              wallet: SELLER,
              quoteAmount: "0.2",
            }),
          ],
          poolAddresses: [PAIR],
          freshness: { status: "ok", fetchedAtUnix: 1 },
        }),
        history: historyStub({}),
      },
    );
    assert.equal(filled.ok, true);
    if (filled.ok) {
      assert.equal(filled.value.wallets[0]?.wallet, SELLER);
      assert.match(filled.value.wallets[0]?.trades[0]?.explanation ?? "", /^Bought /);
    }
  });

  it("builds a Helius URL only when the key is present and never echoes the key", () => {
    delete process.env.HELIUS_API_KEY;
    assert.equal(heliusConfigured(), false);
    assert.equal(heliusAddressTransactionsUrl(SELLER), null);

    process.env.HELIUS_API_KEY = "test-helius-secret-key";
    assert.equal(heliusConfigured(), true);
    const url = heliusAddressTransactionsUrl(SELLER, { limit: 10 });
    assert.ok(url?.includes("api-key=test-helius-secret-key"));
    const redacted = redactSecrets(`failed ${url}`);
    assert.equal(redacted.includes("test-helius-secret-key"), false);
    assert.match(redacted, /redacted/);
  });

  it("calls the Helius history API when a key is present and strips the key from errors", async () => {
    process.env.HELIUS_API_KEY = "test-helius-secret-key";
    const originalFetch = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ error: "nope" }), { status: 500 });
    }) as typeof fetch;
    try {
      await assert.rejects(
        () => fetchHeliusAddressTransactions(SELLER, { limit: 5 }),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.equal(message.includes("test-helius-secret-key"), false);
          assert.match(message, /Helius history HTTP 500/);
          return true;
        },
      );
      assert.equal(seen.length, 1);
      assert.match(seen[0] ?? "", /api\.helius\.xyz/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
