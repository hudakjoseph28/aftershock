import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  atomsToUi,
  curveProgressBps,
  supplyShareBps,
} from "@/lib/live-token/amounts";
import { isContractAddress } from "@/lib/live-token/address";
import { buildHolderGroups } from "@/lib/live-token/groups";
import { SAMPLE_LIVE_MINT } from "@/lib/live-token/constants";

describe("live-token helpers", () => {
  it("formats atom amounts as UI decimals", () => {
    assert.equal(atomsToUi(BigInt(85_000_000_000), 9), "85");
    assert.equal(atomsToUi(BigInt(9_040_844_131), 9), "9.040844131");
    assert.equal(atomsToUi(BigInt(1_000_000), 6), "1");
  });

  it("computes curve progress and supply share in bps", () => {
    assert.equal(curveProgressBps(BigInt(0), BigInt(85_000_000_000)), 0);
    assert.equal(
      curveProgressBps(BigInt(85_000_000_000), BigInt(85_000_000_000)),
      10_000,
    );
    assert.equal(
      curveProgressBps(BigInt(90_000_000_000), BigInt(85_000_000_000)),
      10_000,
    );
    assert.equal(supplyShareBps(BigInt(250), BigInt(1_000)), 2_500);
  });

  it("accepts the sample mint and rejects junk", () => {
    assert.equal(isContractAddress(SAMPLE_LIVE_MINT), true);
    assert.equal(isContractAddress("not-an-address"), false);
  });

  it("keeps pool inventory out of trader holder groups", () => {
    const groups = buildHolderGroups(
      [
        {
          owner: "Dev111111111111111111111111111111111111111",
          amount: "10",
          supplyShareBps: 1000,
          label: "Dev bag",
          isPoolInventory: false,
        },
        {
          owner: "Holder11111111111111111111111111111111111",
          amount: "5",
          supplyShareBps: 500,
          isPoolInventory: false,
        },
      ],
      [
        {
          owner: "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
          amount: "80",
          supplyShareBps: 8000,
          label: "Curve vault",
          isPoolInventory: true,
        },
      ],
      "100",
    );
    const traders = groups.filter((group) => !group.isPoolInventory);
    const inventory = groups.filter((group) => group.isPoolInventory);
    assert.equal(inventory.length, 1);
    assert.equal(inventory[0]?.kind, "curve-vault");
    assert.equal(traders.some((group) => group.kind === "dev-bag"), true);
    assert.equal(
      traders.every((group) =>
        (group.wallets ?? []).every(
          (wallet) => wallet.owner !== "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
        ),
      ),
      true,
    );
  });
});
