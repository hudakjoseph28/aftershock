import { it } from "node:test";
import assert from "node:assert/strict";
import {
  summaryAmount,
  supplyPercent,
  capInput,
  rungLabel,
} from "@/lib/launchFormat";

it("matches rung labels to the active chart currency", () => {
  const raw = "41.950936276";
  assert.equal(capInput(raw), "41.95");
  assert.equal(capInput(""), "");
  assert.equal(rungLabel(+raw, "SOL", 1), "41.95 SOL");
  assert.equal(rungLabel(+raw, "USD", 58.9), "$2.47K");
  assert.equal(rungLabel(62.92604441, "SOL", 1), "62.93 SOL");
  assert.equal(rungLabel(10000, "USDC", 1), "10K USDC");
  assert.ok(+capInput("0.000123456") > 0);
});

it("keeps small proceeds visible and rounds end supply shares", () => {
  assert.equal(supplyPercent(577034242, 1e9), "57.7%");
  assert.equal(supplyPercent(0, 1e9), "0%");
  assert.equal(supplyPercent(123, 1e9), "<0.1%");
  assert.deepEqual(
    [0.473429, 0.373429, 104.896, 0.008567, -0.1, 4651304].map(summaryAmount),
    ["0.473", "0.373", "104.9", "0.0086", "-0.1", "4.65M"],
  );
});
