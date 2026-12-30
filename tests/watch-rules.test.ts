import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POST } from "@/app/v1/watch-rules/route";
import {
  evaluateWatchRule,
  evaluateWatchRules,
  WatchRuleError,
} from "@/lib/watch-rules/index";
import type { ObservationWindow, WatchRule } from "@/lib/watch-rules/types";

const supplyWindow: ObservationWindow = {
  supply: "1000000",
  trades: [
    {
      id: "t1",
      wallet: "WalletX",
      side: "sell",
      amountBase: "80000",
      tSeconds: 10,
      price: "0.002",
    },
    {
      id: "t2",
      wallet: "WalletX",
      side: "sell",
      amountBase: "40000",
      tSeconds: 20,
      price: "0.0018",
    },
    {
      id: "t3",
      wallet: "Other",
      side: "sell",
      amountBase: "200000",
      tSeconds: 21,
      price: "0.0017",
    },
    {
      id: "t4",
      wallet: "WalletX",
      side: "buy",
      amountBase: "50000",
      tSeconds: 22,
      price: "0.0019",
    },
  ],
};

describe("wallet sells supply share", () => {
  it("fires when wallet X sells at least P percent of supply", () => {
    const rule: WatchRule = {
      id: "dev-share",
      condition: {
        type: "wallet-sells-supply-share",
        wallet: "WalletX",
        minPercent: 10,
      },
    };
    const result = evaluateWatchRule(rule, supplyWindow);
    assert.equal(result.fired, true);
    assert.equal(result.action, "alert");
    assert.equal(result.evidence?.measured.soldAmount, "120000");
    assert.equal(result.evidence?.measured.soldPercentOfSupply, 12);
    assert.equal(result.evidence?.trades.length, 2);
    assert.match(result.alert, /Alert: wallet WalletX sold 12% of supply/);
  });

  it("does not fire when wallet X sells less than P percent of supply", () => {
    const rule: WatchRule = {
      condition: {
        type: "wallet-sells-supply-share",
        wallet: "WalletX",
        minPercent: 15,
      },
    };
    const result = evaluateWatchRule(rule, supplyWindow);
    assert.equal(result.fired, false);
    assert.equal(result.evidence, null);
    assert.match(result.alert, /No alert: wallet WalletX sold 12% of supply/);
  });
});

describe("watched wallets sell within a time window", () => {
  const window: ObservationWindow = {
    trades: [
      {
        wallet: "A",
        side: "sell",
        amountBase: "30",
        tSeconds: 0,
      },
      {
        wallet: "B",
        side: "sell",
        amountBase: "40",
        tSeconds: 8,
      },
      {
        wallet: "C",
        side: "sell",
        amountBase: "100",
        tSeconds: 9,
      },
      {
        wallet: "A",
        side: "sell",
        amountBase: "50",
        tSeconds: 40,
      },
    ],
  };

  it("fires when watched wallets sell at least Y within Z seconds", () => {
    const rule: WatchRule = {
      condition: {
        type: "watched-wallets-sell",
        wallets: ["A", "B"],
        minAmount: "70",
        withinSeconds: 10,
      },
    };
    const result = evaluateWatchRule(rule, window);
    assert.equal(result.fired, true);
    assert.equal(result.evidence?.measured.soldAmount, "70");
    assert.equal(result.evidence?.measured.windowStartSeconds, 0);
    assert.equal(result.evidence?.measured.windowEndSeconds, 8);
    assert.deepEqual(
      result.evidence?.trades.map((trade) => trade.wallet),
      ["A", "B"],
    );
    assert.match(result.alert, /Alert: watched wallets sold 70 tokens within 10 seconds/);
  });

  it("does not fire when the watched sells fall outside Z seconds", () => {
    const rule: WatchRule = {
      condition: {
        type: "watched-wallets-sell",
        wallets: ["A", "B"],
        minAmount: "70",
        withinSeconds: 5,
      },
    };
    const result = evaluateWatchRule(rule, window);
    assert.equal(result.fired, false);
    assert.equal(result.evidence, null);
    assert.match(result.alert, /No alert: watched wallets did not sell 70 tokens within 5 seconds/);
  });
});

describe("price drop", () => {
  it("fires when price drops at least P percent", () => {
    const rule: WatchRule = {
      condition: { type: "price-drop", minPercent: 20 },
    };
    const result = evaluateWatchRule(rule, {
      prices: [
        { tSeconds: 0, price: "1" },
        { tSeconds: 5, price: "1.1" },
        { tSeconds: 12, price: "0.85" },
      ],
    });
    assert.equal(result.fired, true);
    assert.equal(result.evidence?.measured.startPrice, "1.1");
    assert.equal(result.evidence?.measured.endPrice, "0.85");
    assert.ok((result.evidence?.measured.dropPercent ?? 0) >= 20);
    assert.match(result.alert, /Alert: price dropped /);
  });

  it("does not fire when the drop stays below P percent", () => {
    const rule: WatchRule = {
      condition: { type: "price-drop", minPercent: 20 },
    };
    const result = evaluateWatchRule(rule, {
      prices: [
        { tSeconds: 0, price: "1" },
        { tSeconds: 4, price: "0.9" },
      ],
    });
    assert.equal(result.fired, false);
    assert.equal(result.evidence, null);
    assert.match(result.alert, /No alert: price dropped 10%/);
  });
});

describe("watch-only actions", () => {
  it("rejects exit actions", () => {
    assert.throws(
      () =>
        evaluateWatchRule(
          {
            condition: { type: "price-drop", minPercent: 10 },
            action: "exit-fully" as never,
          },
          { prices: [{ tSeconds: 0, price: "1" }] },
        ),
      (error: unknown) =>
        error instanceof WatchRuleError &&
        /alerts only/.test(error.message),
    );
  });

  it("evaluates several rules against the same window", () => {
    const results = evaluateWatchRules(
      [
        {
          condition: {
            type: "wallet-sells-supply-share",
            wallet: "WalletX",
            minPercent: 10,
          },
        },
        {
          condition: { type: "price-drop", minPercent: 50 },
        },
      ],
      supplyWindow,
    );
    assert.equal(results[0].fired, true);
    assert.equal(results[1].fired, false);
  });
});

describe("POST /v1/watch-rules", () => {
  it("returns fired, evidence, and an alert sentence", async () => {
    const response = await POST(
      new Request("http://localhost/v1/watch-rules", {
        method: "POST",
        body: JSON.stringify({
          rule: {
            condition: {
              type: "wallet-sells-supply-share",
              wallet: "WalletX",
              minPercent: 10,
            },
          },
          observations: supplyWindow,
        }),
      }),
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.value.wallet, false);
    assert.equal(body.value.transactions, false);
    assert.equal(body.value.results[0].fired, true);
    assert.equal(body.value.results[0].action, "alert");
    assert.match(body.value.results[0].alert, /Alert:/);
    assert.ok(body.value.results[0].evidence);
  });

  it("returns a non-fire result for a quiet window", async () => {
    const response = await POST(
      new Request("http://localhost/v1/watch-rules", {
        method: "POST",
        body: JSON.stringify({
          rules: [
            {
              condition: { type: "price-drop", minPercent: 25 },
            },
          ],
          observations: {
            prices: [
              { tSeconds: 0, price: "2" },
              { tSeconds: 3, price: "1.9" },
            ],
          },
        }),
      }),
    );
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.value.results[0].fired, false);
    assert.match(body.value.results[0].alert, /No alert:/);
  });
});
