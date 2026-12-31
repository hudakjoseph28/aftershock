import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { enrichLiveToken } from "@/lib/live-token/load";
import { loadHolders } from "@/lib/live-token/holders";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { loadPoolState } from "@/lib/live-token/pool";
import { loadTokenAnalytics } from "@/lib/token-analytics/index";
import { runWhatIf } from "@/lib/what-if/what-if";
import { sellableHolders } from "@/lib/live-token/exclusions";

const PUMP_CURVE_MINT = "CnvvfudV1mWfbzKTyWWZw8ErWEXGzb2KCb2Q94ERpump";
const MIGRATED_MINT = "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh";
const FARTCOIN_PAIR = "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw";
const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const BINANCE = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

async function networkAvailable(): Promise<boolean> {
  try {
    const response = await fetch("https://api.mainnet.solana.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function loadMintHolders(mint: string) {
  const resolved = await resolveLiveAddress(mint);
  assert.equal(resolved.ok, true, resolved.ok ? "" : resolved.error.message);
  if (!resolved.ok) throw new Error("resolve failed");
  const pool = await loadPoolState(resolved.value);
  const holders = await loadHolders(
    resolved.value,
    pool.decimals,
    pool.supplyAtoms,
  );
  return { resolved: resolved.value, holders };
}

describe("holder exclusions mainnet", () => {
  it("excludes the pump.fun bonding curve on a coin still on the curve", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const { resolved, holders } = await loadMintHolders(PUMP_CURVE_MINT);
    if (holders.freshness.status === "unknown") {
      t.skip("holder snapshot unavailable");
      return;
    }
    assert.equal(
      holders.holders.every((row) => row.excludedFromSellImpact !== true),
      true,
    );
    const curve = (holders.excluded ?? []).find(
      (row) => row.exclusionKind === "pumpfun-bonding-curve",
    );
    assert.ok(
      curve,
      `expected pump.fun curve exclusion, got ${(holders.excluded ?? [])
        .map((row) => row.exclusionKind)
        .join(",")}`,
    );
    assert.equal(curve?.label, "pump.fun curve");
    assert.equal(
      sellableHolders(holders.holders).some((row) => row.owner === curve?.owner),
      false,
    );

    const enrich = await enrichLiveToken({ address: PUMP_CURVE_MINT });
    assert.equal(enrich.ok, true, enrich.ok ? "" : enrich.error.message);
    if (!enrich.ok) return;
    assert.ok(Array.isArray(enrich.value.snapshot.excluded));
    assert.equal(
      enrich.value.snapshot.excluded?.some(
        (row) => row.exclusionKind === "pumpfun-bonding-curve",
      ),
      true,
    );
    assert.equal(resolved.mint, PUMP_CURVE_MINT);
  });

  it("keeps migrated pool inventory out of sell-impact and accepts a pair paste", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const analytics = await loadTokenAnalytics({
      mint: MIGRATED_MINT,
      topHolderLimit: 10,
      walletLimit: 8,
    });
    assert.equal(analytics.ok, true, analytics.ok ? "" : analytics.error.message);
    if (!analytics.ok) return;
    assert.ok(Array.isArray(analytics.value.excluded));
    assert.equal(
      analytics.value.topHolderSells.every((row) => {
        const excluded = analytics.value.excluded ?? [];
        return !excluded.some(
          (item) => item.owner === row.owner || item.wallet === row.owner,
        );
      }),
      true,
    );
    assert.equal(
      (analytics.value.excluded ?? []).some((row) =>
        ["pool-vault", "lp-vault", "damm-vault", "program-owned"].includes(
          row.exclusionKind,
        ),
      ),
      true,
    );

    const pair = await loadTokenAnalytics({
      mint: FARTCOIN_PAIR,
      topHolderLimit: 5,
      walletLimit: 5,
    });
    assert.equal(pair.ok, true, pair.ok ? "" : pair.error.message);
    if (!pair.ok) return;
    assert.equal(pair.value.inputKind, "pair");
    assert.ok(Array.isArray(pair.value.excludedInventory));
  });

  it("labels a CEX-held coin and a locked coin", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const bonk = await loadMintHolders(BONK_MINT);
    if (bonk.holders.freshness.status !== "unknown") {
      const cex = (bonk.holders.excluded ?? []).find(
        (row) => row.owner === BINANCE || row.exclusionKind === "cex-hot-wallet",
      );
      assert.ok(cex, "BONK top holders should include a known CEX wallet");
      assert.equal(cex?.label, "CEX hot wallet");
      assert.equal(
        bonk.holders.holders.some((row) => row.owner === BINANCE),
        false,
      );
    }

    const jup = await loadTokenAnalytics({
      mint: JUP_MINT,
      topHolderLimit: 15,
      walletLimit: 8,
    });
    assert.equal(jup.ok, true, jup.ok ? "" : jup.error.message);
    if (!jup.ok) return;
    const locked = (jup.value.excluded ?? []).find((row) =>
      ["jupiter-lock", "meteora-lock", "streamflow-lock", "locker", "vesting"].includes(
        row.exclusionKind,
      ),
    );
    assert.ok(
      locked,
      `JUP should exclude a lock or vesting account, got ${(jup.value.excluded ?? [])
        .map((row) => `${row.exclusionKind}:${row.owner}`)
        .join(",")}`,
    );
    assert.equal(
      jup.value.topHolderSells.some((row) => row.owner === locked?.owner),
      false,
    );
  });

  it("omits an excluded what-if wallet from sellers and lists it in excluded[]", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }
    const bonk = await loadMintHolders(BONK_MINT);
    const seller = sellableHolders(bonk.holders.holders).find(
      (row) => Number(row.amount) > 0,
    );
    if (!seller) {
      t.skip("no sellable BONK holder available");
      return;
    }
    const result = await runWhatIf({
      address: BONK_MINT,
      wallets: [BINANCE, seller.owner],
      shareSoldBps: 100,
      candleCount: 4,
    });
    if (!result.ok && result.error.code === "holders-unavailable") {
      t.skip("holder snapshot unavailable");
      return;
    }
    if (
      !result.ok &&
      result.error.message === "Selected wallets have no sellable balance."
    ) {
      t.skip("wallet bag read unavailable");
      return;
    }
    assert.equal(result.ok, true, result.ok ? "" : result.error.message);
    if (!result.ok) return;
    assert.equal(
      result.value.sellers.some((row) => row.wallet === BINANCE),
      false,
    );
    assert.equal(
      (result.value.excluded ?? []).some((row) => row.owner === BINANCE),
      true,
    );
    assert.equal(
      result.value.sellers.some((row) => row.wallet === seller.owner),
      true,
    );
    assert.equal(
      result.value.sellers.every((row) => row.excludedFromSellImpact !== true),
      true,
    );
  });
});
