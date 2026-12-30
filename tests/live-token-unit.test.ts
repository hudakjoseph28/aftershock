import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  atomsToUi,
  curveProgressBps,
  supplyShareBps,
} from "@/lib/live-token/amounts";
import { isContractAddress } from "@/lib/live-token/address";
import { buildHolderGroups } from "@/lib/live-token/groups";
import { unsellableOwnerReason } from "@/lib/live-token/holders";
import { DAMM_V2_POOL_AUTHORITY } from "@/lib/live-token/constants";
import {
  SAMPLE_LIVE_MINT,
  SAMPLE_LIVE_MINTS,
  SAMPLE_MIGRATED_MINT,
} from "@/lib/live-token/constants";
import {
  applyEnrichment,
  deferredCreator,
  deferredHoldersFreshness,
  DEFERRED_CREATOR_EVIDENCE,
} from "@/lib/live-token/snapshot";
import { isSampleMint } from "@/lib/live-token/samples";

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
      traders.find((group) => group.kind === "dev-bag")?.tokenAmount,
      "10",
    );
    assert.equal(
      traders.every((group) =>
        (group.wallets ?? []).every(
          (wallet) => wallet.owner !== "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
        ),
      ),
      true,
    );
  });

  it("keeps a known zero creator bag instead of dropping it", () => {
    const groups = buildHolderGroups(
      [
        {
          owner: "Dev111111111111111111111111111111111111111",
          amount: "0",
          supplyShareBps: 0,
          label: "Dev bag",
          isPoolInventory: false,
        },
      ],
      [],
      "100",
    );
    const dev = groups.find((group) => group.kind === "dev-bag");
    assert.equal(dev?.tokenAmount, "0");
    assert.equal(dev?.supplyShareBps, 0);
  });

  it("recognizes the GME and SAN sample mints", () => {
    assert.equal(isSampleMint(SAMPLE_LIVE_MINT), true);
    assert.equal(isSampleMint(SAMPLE_MIGRATED_MINT), true);
    assert.deepEqual([...SAMPLE_LIVE_MINTS], [SAMPLE_LIVE_MINT, SAMPLE_MIGRATED_MINT]);
    assert.equal(isSampleMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), false);
  });

  it("keeps the fast snapshot free of deferred creator and holder data", () => {
    const creator = deferredCreator("BAGSB9TpGrZxQbEsrEznv5jXXdwyP6AXerN8aVRiAmcv");
    assert.equal(creator.status, "unknown");
    assert.equal(creator.holdingStatus, "unknown");
    assert.equal(creator.poolCreator, "BAGSB9TpGrZxQbEsrEznv5jXXdwyP6AXerN8aVRiAmcv");
    assert.equal(creator.evidence.includes(DEFERRED_CREATOR_EVIDENCE), true);
    assert.equal(deferredHoldersFreshness().status, "unknown");
  });

  it("merges lazy creator and bundle data onto a core snapshot", () => {
    const core = {
      snapshot: {
        address: SAMPLE_LIVE_MINT,
        mint: SAMPLE_LIVE_MINT,
        decimals: 9,
        supply: "100",
        fetchedAtUnix: 1,
        pool: {
          poolAddress: "F7ZRywHp7sAEhRLrjXvuPwVDqwrugoMUAri4nukpSmdc",
          configAddress: "4L8iJcMNTuraD6Lscjd9kRgA7ttQ672LXBXy5oapXnnj",
          baseMint: SAMPLE_LIVE_MINT,
          quoteMint: "So11111111111111111111111111111111111111112",
          sqrtPrice: "1",
          price: "0.1",
          quoteReserve: "1",
          baseReserve: "1",
          migrationQuoteThreshold: "85",
          curveProgressBps: 0,
          migrated: false,
        },
        candles: [{ t: 1, open: "0.1", high: "0.1", low: "0.1", close: "0.1", volumeQuote: "0" }],
        holders: [],
        holderGroups: [],
        creator: deferredCreator(),
        suspectedBundles: [],
        source: "mainnet" as const,
        quoteKind: "dbc" as const,
      },
      freshness: {
        pool: { status: "ok" as const, fetchedAtUnix: 1 },
        candles: { status: "ok" as const, fetchedAtUnix: 1 },
        holders: deferredHoldersFreshness(),
        metadata: { status: "ok" as const, fetchedAtUnix: 1 },
      },
      fingerprint: "core",
    };
    const merged = applyEnrichment(core, {
      mint: SAMPLE_LIVE_MINT,
      decimals: 9,
      supplyAtoms: "100000000000",
      holders: [
        {
          owner: "DtfLhjDinSS55ze1eirDuqMTtuhjuktbfcobwvzdpKa2",
          amount: "0",
          supplyShareBps: 0,
          label: "Dev bag",
          isPoolInventory: false,
        },
      ],
      inventory: [],
      holderGroups: [
        {
          id: "dev-bag",
          kind: "dev-bag",
          label: "Dev bag",
          tokenAmount: "0",
          supplyShareBps: 0,
          walletCount: 1,
          isPoolInventory: false,
        },
      ],
      creator: {
        status: "known",
        wallet: "DtfLhjDinSS55ze1eirDuqMTtuhjuktbfcobwvzdpKa2",
        source: "bags-api",
        holdingStatus: "unknown",
        evidence: ["Bags creator API named DtfLhjDinSS55ze1eirDuqMTtuhjuktbfcobwvzdpKa2."],
      },
      suspectedBundles: [],
      holdersFreshness: { status: "ok", fetchedAtUnix: 2, source: "rugcheck-report" },
    });
    assert.equal(merged.snapshot.creator?.status, "known");
    assert.equal(merged.snapshot.creator?.holdingStatus, "zero");
    assert.equal(merged.snapshot.holders.length, 1);
    assert.equal(merged.freshness.holders.status, "ok");
    assert.equal(merged.snapshot.pool.price, "0.1");
    assert.equal(merged.snapshot.candles.length, 1);
  });

  it("treats pool authorities and program-owned accounts as unsellable", () => {
    assert.equal(
      unsellableOwnerReason(DAMM_V2_POOL_AUTHORITY, null),
      "Locker or program account",
    );
    assert.equal(
      unsellableOwnerReason(
        "BMB5N5YjfB7eBLNv4gBQq2U4bPiScHVkbPP8t6nC7cpF",
        "11111111111111111111111111111111",
      ),
      null,
    );
  });
});
