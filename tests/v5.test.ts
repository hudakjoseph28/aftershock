import { test } from "node:test";
import assert from "node:assert/strict";
import { readWatch, waiting } from "../src/lib/watchAdapter";
import { valid, dev, type Snapshot } from "../src/lib/analysis";
import { migratedSample, sample } from "../src/lib/model";
import { POST as conditions } from "../src/app/v1/conditions/route";
import { POST as launchPlan } from "../src/app/v1/launch-plan/route";
import { presetById } from "../src/lib/drydock/presets";
import type { Fill } from "../src/lib/drydock/contract";

test("handoff accepts both sample mints and rejects wrong byte lengths", () => {
  assert.ok(valid(sample) && valid(migratedSample));
  assert.equal(valid("1".repeat(33)), false);
  assert.equal(valid("not a mint"), false);
});
test("known zero remains distinct from unavailable creator data", () => {
  assert.equal(
    dev({ creator: { holdingStatus: "zero" } } as Snapshot),
    "0% · Dev holds none",
  );
  assert.equal(dev({} as Snapshot), "Unknown");
});
test("missing wallet feed stays empty", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 404 }),
  );
  assert.deepEqual(
    await readWatch(sample, [migratedSample], new AbortController().signal),
    waiting,
  );
});
const post = (data: unknown) =>
  new Request("http://localhost/", {
    method: "POST",
    body: JSON.stringify(data),
  });
test("appending launch conditions preserves the opening fills and previous conditions", async () => {
  const buy = "10";
  const response = await launchPlan(
    post({
      launch: presetById("bags-default")!.config,
      flow: { shape: "early-wallets-trim", seed: 42 },
      plan: {
        name: "Opening",
        summary: "Creator buy",
        rungs: [
          {
            id: "creator",
            label: "Creator",
            side: "buy",
            size: { kind: "quote", amount: buy },
            trigger: { type: "launch" },
          },
        ],
      },
    }),
  );
  assert.equal(response.status, 200);
  let previous: Fill[] = (await response.json()).value.result.fills.slice(0, 6);
  assert.equal(previous.length, 6);
  const sequence: string[] = [];
  for (const key of ["snipers", "trim", "bond", "slices", "wave"]) {
    sequence.push(key);
    const r = await conditions(post({ buy, conditions: sequence }));
    assert.equal(r.status, 200);
    const fills: Fill[] = (await r.json()).fills;
    assert.ok(fills.length > previous.length);
    assert.deepEqual(
      fills.slice(0, previous.length).map((f) => f.priceAfter),
      previous.map((f) => f.priceAfter),
    );
    previous = fills;
  }
  assert.equal(
    previous.filter((f) => f.actorGroupId === "dev-bag" && f.side === "sell")
      .length,
    5,
  );
});
