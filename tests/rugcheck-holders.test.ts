import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRugcheckHolders } from "@/lib/live-token/holders";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";

const market: ResolvedLiveMarket = {
  pastedAddress: "mint",
  inputAddress: "mint",
  inputKind: "mint",
  mint: "mint",
  dbcPoolAddress: "F7ZRywHp7sAEhRLrjXvuPwVDqwrugoMUAri4nukpSmdc",
  activePoolAddress: "F7ZRywHp7sAEhRLrjXvuPwVDqwrugoMUAri4nukpSmdc",
  activeVenue: "dbc",
  migrated: false,
  creator: "Creator11111111111111111111111111111111111",
  baseVault: "HU9kSPfqKkWcGwABXPTSBgL4U1a6Qv5WoADVfcs5xvcn",
  quoteMint: "So11111111111111111111111111111111111111112",
  dex: "meteora-dbc",
  quoteMethod: "dbc",
  sources: ["rpc"],
  pools: [],
};

describe("rugcheck holder parsing", () => {
  it("excludes vaults, AMM accounts, and lockers, then merges by owner", () => {
    const parsed = parseRugcheckHolders(
      {
        topHolders: [
          {
            address: "HU9kSPfqKkWcGwABXPTSBgL4U1a6Qv5WoADVfcs5xvcn",
            owner: "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
            amount: "800",
          },
          {
            address: "acct-a",
            owner: "OwnerA",
            amount: "50",
          },
          {
            address: "acct-b",
            owner: "OwnerA",
            amount: "25",
          },
          {
            address: "locker-acct",
            owner: "LockerOwner",
            amount: "10",
          },
        ],
        markets: [
          {
            pubkey: "F7ZRywHp7sAEhRLrjXvuPwVDqwrugoMUAri4nukpSmdc",
            liquidityA: "HU9kSPfqKkWcGwABXPTSBgL4U1a6Qv5WoADVfcs5xvcn",
          },
        ],
        knownAccounts: {
          "locker-acct": { name: "Locker", type: "LOCKER" },
        },
        totalHolders: 12,
        fileMeta: { image: "https://example.com/token.png" },
      },
      market,
      0,
      BigInt(1000),
    );
    assert.equal(parsed.inventory.length, 2);
    assert.equal(
      parsed.inventory.some((row) => row.tokenAccount === "locker-acct"),
      true,
    );
    assert.equal(
      parsed.inventory.find((row) => row.tokenAccount === "locker-acct")?.label,
      "Locker",
    );
    assert.equal(
      parsed.inventory.find((row) => row.tokenAccount === "locker-acct")
        ?.exclusionKind,
      "locker",
    );
    assert.equal(parsed.holders[0]?.excludedFromSellImpact, false);
    assert.equal(parsed.holders.length, 1);
    assert.equal(parsed.holders[0]?.owner, "OwnerA");
    assert.equal(parsed.holders[0]?.amount, "75");
    assert.equal(parsed.totalHolders, 12);
    assert.equal(parsed.imageUrl, "https://example.com/token.png");
  });
});
