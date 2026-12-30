import assert from "node:assert/strict";
import { it } from "node:test";
import { drydockEngine } from "@/lib/drydock/engine";
import { LAUNCH_PRESETS } from "@/lib/drydock/presets";
import { defaults, launches, plans, positionAtFill } from "@/lib/planner";
import { simulated, history, money } from "@/lib/chartData";
import type {
  LiveTokenSnapshot,
  SimulationResult,
} from "@/lib/engine/contract";

it("runs every launch preset and path without skipped steps or manufactured candles", async () => {
  for (const { config } of LAUNCH_PRESETS) {
    for (const launch of launches.keys()) {
      const runs = plans({ ...defaults(config), launch });
      assert.equal(runs.length, launch === 4 ? 2 : 1);
      for (const { scenario } of runs) {
        const response = await drydockEngine.runScenario({ scenario });
        assert.ok(response.ok);
        const r = response.value.result;
        assert.deepEqual(r.skippedSteps, []);
        const bars = simulated(r, 0);
        assert.equal(bars.length, r.fills.length);
        assert.ok(bars.length >= 6);
        for (const [i, b] of bars.entries()) {
          assert.equal(b.open, i ? bars[i - 1].close : +r.chart[0].price);
          assert.equal(b.close, +r.fills[i].priceAfter);
          assert.equal(b.low, Math.min(b.open, b.close));
          assert.equal(b.high, Math.max(b.open, b.close));
        }
      }
    }
  }
});

it("sends only selected balances, excluding inventory, with a common live clock", () => {
  const snap = {
    decimals: 9,
    supply: "1000000000",
    fetchedAtUnix: 123,
    holderGroups: [],
    holders: [
      { owner: "a", amount: "123456789.123456789" },
      { owner: "b", amount: "0.000000002" },
      { owner: "c", amount: "10", isPoolInventory: true },
    ],
  } as unknown as LiveTokenSnapshot;
  const settings = {
    ...defaults(LAUNCH_PRESETS[1].config),
    seller: "selected",
  };
  assert.deepEqual(plans(settings, snap), []);
  const runs = plans({ ...settings, wallets: ["a", "b", "c"] }, snap);
  assert.deepEqual(
    runs.map((r) => r.scenario.steps.length),
    [1, 4, 2],
  );
  for (const { scenario } of runs) {
    assert.equal(scenario.clockStartUnix, 123);
    assert.equal(scenario.holderGroups.length, 1);
    const seller = scenario.holderGroups[0];
    assert.equal(seller.kind, "custom");
    assert.equal(seller.walletCount, 2);
    assert.equal(seller.tokenAmount, "123456789.123456791");
  }
});

it("groups history on UTC boundaries and preserves OHLC and volume", () => {
  const source = [0, 300, 600, 900, 3600].map((t, i) => ({
    t,
    open: String(i + 1),
    close: String(i + 2),
    high: String(i + 3),
    low: "1",
    volumeQuote: "2",
  }));
  assert.equal(history(source, 300).length, 5);
  const rows = history(source, 900);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], {
    t: 0,
    open: 1,
    close: 4,
    high: 5,
    low: 1,
    volume: 6,
  });
  assert.deepEqual(
    history(source, 3600).map((b) => b.volume),
    [8, 2],
  );
  assert.equal(money(-703.24, true), "-$703.24");
  assert.equal(money(-703.24, false), "-703.24");
});

it("marks a stop at the first triggering fill and keeps the held value separate", () => {
  const position = (prices: number[]) =>
    positionAtFill(
      {
        chart: [{ price: "100" }],
        fills: prices.map((priceAfter) => ({ priceAfter: String(priceAfter) })),
        poolAfter: { price: String(prices.at(-1)) },
      } as unknown as SimulationResult,
      { size: 2, stop: -20, take: 50 },
    );
  assert.equal(position([70]).hit, 0);
  const sliced = position([92, 85, 80, 70]);
  assert.equal(sliced.hit, 2);
  assert.equal(sliced.exit, 1.6);
  assert.equal(sliced.final, 1.4);
  assert.equal(position([110, 150, 70]).trigger, "Take profit");
  assert.equal(position([90]).hit, -1);
});
