import { it } from "node:test";
import assert from "node:assert/strict";
import { POST } from "@/app/v1/launch-plan/route";
import { presetById } from "@/lib/drydock/presets";
import { compare, styles, launchBars, type Rehearsal } from "@/lib/rehearsal";
import { starterPlans } from "@/lib/launch-plan/index";

const launch = presetById("bags-default")!.config;
async function run(input: object): Promise<Rehearsal> {
  const res = await POST(
    new Request("http://localhost/v1/launch-plan", {
      method: "POST",
      body: JSON.stringify({ launch, ...input }),
    }),
  );
  const body = await res.json();
  assert.equal(res.status, 200, body.error?.message);
  return body.value;
}
it("keeps the plan and seed fixed across comparison styles", async () => {
  for (const shape of Object.keys(styles)) {
    const { result: r, comparison } = await run({
      starter: "market-cap-ladder",
      flow: {
        shape,
        seed: 17,
        custom: { durationSeconds: 300, intensity: 0.2, buyProbability: 0.7 },
      },
    });
    assert.equal(r.seed, 17);
    assert.equal(r.shape, shape);
    assert.deepEqual(
      comparison.map((w) => w.shape),
      compare,
    );
    const summary = comparison.find((w) => w.shape === shape);
    if (summary) {
      assert.equal(summary.cap, r.chart.at(-1)!.marketCapQuote);
      assert.equal(summary.proceeds, r.creator.proceedsQuote);
      assert.equal(summary.pnl, r.ordinaryBuyer.pnlQuote);
      assert.equal(summary.bond, r.timeToBondSeconds);
    }
  }
});
it("removes a pre-unlock sell including its slices while preserving the seeded crowd", async () => {
  const plan = starterPlans(launch)[2];
  plan.rungs[1].trigger = { type: "elapsed-seconds", seconds: 10 };
  const baseline = await run({ plan });
  assert.ok(
    baseline.result.fills.some(
      (f) => f.actor === "creator" && f.side === "sell" && f.tSeconds < 60,
    ),
  );
  for (const lock of ["60s", "5m", "Until bond"]) {
    const { result, blocked } = await run({ plan, lock });
    assert.deepEqual(result.backgroundTape, baseline.result.backgroundTape);
    assert.deepEqual(blocked, [plan.rungs[1].id]);
    assert.ok(
      !result.fills.some((f) => f.actor === "creator" && f.side === "sell"),
    );
  }
});
it("uses only fills through the cursor and leaves an empty launch blank", async () => {
  const dead = await run({ flow: { shape: "dead-launch" }, starter: "hold" });
  assert.deepEqual(launchBars(dead.result, 0), []);
  const { result } = await run({ starter: "market-cap-ladder" });
  for (let i = 1; i <= result.fills.length; i++) {
    const bars = launchBars(result, i);
    const fills = result.fills.slice(0, i);
    assert.equal(bars.at(-1)!.close, +fills.at(-1)!.priceAfter);
    const prices = fills.flatMap((f) => [+f.priceBefore, +f.priceAfter]);
    assert.equal(Math.max(...bars.map((b) => b.high)), Math.max(...prices));
    assert.equal(Math.min(...bars.map((b) => b.low)), Math.min(...prices));
  }
});
