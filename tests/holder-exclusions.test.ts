import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DAMM_V2_POOL_AUTHORITY,
  DBC_POOL_AUTHORITY,
  INCINERATOR,
  JUPITER_LOCK_PROGRAM_ID,
  PUMPFUN_PROGRAM_ID,
  STREAMFLOW_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
} from "@/lib/live-token/constants";
import {
  CEX_HOT_WALLETS,
  classifyHolderExclusion,
  excludedRowsFromInventory,
  pumpfunBondingCurveAddress,
  sellableHolders,
} from "@/lib/live-token/exclusions";
import { parseRugcheckHolders } from "@/lib/live-token/holders";
import { applyEnrichment, deferredCreator, deferredHoldersFreshness } from "@/lib/live-token/snapshot";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";

const USER = "BMB5N5YjfB7eBLNv4gBQq2U4bPiScHVkbPP8t6nC7cpF";
const BINANCE = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const PUMP_MINT = "CnvvfudV1mWfbzKTyWWZw8ErWEXGzb2KCb2Q94ERpump";

const market: ResolvedLiveMarket = {
  pastedAddress: PUMP_MINT,
  inputAddress: PUMP_MINT,
  inputKind: "mint",
  mint: PUMP_MINT,
  activePoolAddress: "Pool111111111111111111111111111111111111111",
  activeVenue: "pumpfun-curve",
  migrated: false,
  baseVault: "Vault11111111111111111111111111111111111111",
  quoteMint: "So11111111111111111111111111111111111111112",
  dex: "pumpfun",
  quoteMethod: "constant-product",
  sources: ["rpc"],
  pools: [],
};

describe("holder exclusion classifier", () => {
  it("labels pool vaults, burn, incinerator, CEX, locks, curve, and program accounts", () => {
    assert.equal(
      classifyHolderExclusion({ owner: DBC_POOL_AUTHORITY })?.exclusionKind,
      "curve-vault",
    );
    assert.equal(
      classifyHolderExclusion({ owner: DAMM_V2_POOL_AUTHORITY })?.label,
      "DAMM vault",
    );
    assert.equal(
      classifyHolderExclusion({ owner: INCINERATOR })?.exclusionKind,
      "incinerator",
    );
    assert.equal(
      classifyHolderExclusion({ owner: SYSTEM_PROGRAM_ID })?.exclusionKind,
      "burn",
    );
    assert.equal(
      classifyHolderExclusion({ owner: BINANCE })?.label,
      "CEX hot wallet",
    );
    assert.equal(CEX_HOT_WALLETS.has(BINANCE), true);
    assert.equal(
      classifyHolderExclusion({
        owner: USER,
        ownerProgram: STREAMFLOW_PROGRAM_ID,
      })?.exclusionKind,
      "streamflow-lock",
    );
    assert.equal(
      classifyHolderExclusion({
        owner: USER,
        ownerProgram: JUPITER_LOCK_PROGRAM_ID,
        knownName: "Jupiter Locker",
      })?.exclusionKind,
      "jupiter-lock",
    );
    assert.equal(
      classifyHolderExclusion({
        owner: USER,
        ownerProgram: JUPITER_LOCK_PROGRAM_ID,
        knownName: "Meteora Lock",
      })?.exclusionKind,
      "meteora-lock",
    );
    const curve = pumpfunBondingCurveAddress(PUMP_MINT);
    assert.ok(curve);
    assert.equal(
      classifyHolderExclusion({ owner: curve!, market })?.exclusionKind,
      "pumpfun-bonding-curve",
    );
    assert.equal(
      classifyHolderExclusion({
        owner: USER,
        ownerProgram: PUMPFUN_PROGRAM_ID,
      })?.label,
      "pump.fun curve",
    );
    assert.equal(
      classifyHolderExclusion({
        owner: "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
      })?.exclusionKind,
      "curve-vault",
    );
    assert.equal(
      classifyHolderExclusion({
        owner: USER,
        ownerProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      }),
      null,
    );
    assert.equal(
      classifyHolderExclusion({
        owner: USER,
        ownerProgram: SYSTEM_PROGRAM_ID,
      }),
      null,
    );
  });

  it("keeps excluded inventory out of sellable holders and builds excluded rows", () => {
    const parsed = parseRugcheckHolders(
      {
        topHolders: [
          {
            address: "curve-ata",
            owner: pumpfunBondingCurveAddress(PUMP_MINT) ?? "curve",
            amount: "800",
          },
          { address: "cex-ata", owner: BINANCE, amount: "50" },
          { address: "user-ata", owner: USER, amount: "150" },
          {
            address: "burn-ata",
            owner: INCINERATOR,
            amount: "10",
          },
        ],
        knownAccounts: {
          [BINANCE]: { name: "Binance", type: "CEX" },
        },
      },
      market,
      0,
      BigInt(1010),
    );
    assert.equal(parsed.holders.length, 1);
    assert.equal(parsed.holders[0]?.owner, USER);
    assert.equal(sellableHolders(parsed.holders).length, 1);
    const excluded = excludedRowsFromInventory(parsed.inventory);
    assert.equal(excluded.length, 3);
    assert.equal(
      excluded.some((row) => row.exclusionKind === "pumpfun-bonding-curve"),
      true,
    );
    assert.equal(
      excluded.some((row) => row.exclusionKind === "cex-hot-wallet"),
      true,
    );
    assert.equal(
      excluded.some((row) => row.exclusionKind === "incinerator"),
      true,
    );
    for (const row of excluded) {
      assert.equal(row.excludedFromSellImpact, true);
      assert.ok(row.label);
      assert.ok(row.reason);
      assert.equal(row.wallet, row.owner);
    }
  });

  it("adds excluded[] on enrich without dropping v6 holder fields", () => {
    const merged = applyEnrichment(
      {
        snapshot: {
          address: PUMP_MINT,
          mint: PUMP_MINT,
          decimals: 6,
          supply: "100",
          fetchedAtUnix: 1,
          pool: {
            poolAddress: "pool",
            configAddress: "config",
            baseMint: PUMP_MINT,
            quoteMint: "So11111111111111111111111111111111111111112",
            sqrtPrice: "1",
            price: "0.1",
            quoteReserve: "1",
            baseReserve: "1",
            migrationQuoteThreshold: "85",
            curveProgressBps: 0,
            migrated: false,
          },
          candles: [],
          holders: [],
          holderGroups: [],
          source: "mainnet",
          quoteKind: "live",
        },
        freshness: {
          pool: { status: "ok", fetchedAtUnix: 1 },
          candles: { status: "ok", fetchedAtUnix: 1 },
          holders: deferredHoldersFreshness(),
          metadata: { status: "ok", fetchedAtUnix: 1 },
        },
        fingerprint: "core",
      },
      {
        mint: PUMP_MINT,
        decimals: 6,
        supplyAtoms: "1000000",
        holders: [
          {
            owner: USER,
            amount: "10",
            supplyShareBps: 1000,
            isPoolInventory: false,
          },
        ],
        inventory: [
          {
            owner: BINANCE,
            amount: "20",
            supplyShareBps: 2000,
            label: "CEX hot wallet",
            isPoolInventory: true,
            exclusionKind: "cex-hot-wallet",
            excludedFromSellImpact: true,
            exclusionReason: "cex-hot-wallet",
          },
        ],
        holderGroups: [],
        creator: deferredCreator(),
        suspectedBundles: [],
        holdersFreshness: { status: "ok", fetchedAtUnix: 2 },
      },
    );
    assert.equal(merged.snapshot.holders[0]?.owner, USER);
    assert.equal(merged.snapshot.holders[0]?.wallet, USER);
    assert.equal(merged.snapshot.holders[0]?.excludedFromSellImpact, false);
    assert.equal(merged.snapshot.excluded?.[0]?.exclusionKind, "cex-hot-wallet");
    assert.equal(merged.snapshot.excluded?.[0]?.label, "CEX hot wallet");
  });
});
