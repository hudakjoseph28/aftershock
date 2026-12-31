import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { enrichLiveToken, loadLiveToken, pollLiveToken } from "@/lib/live-token/index";
import {
  SAMPLE_LIVE_MINT,
  SAMPLE_LIVE_POOL,
  SAMPLE_MIGRATED_MINT,
} from "@/lib/live-token/constants";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const DAMM_V1_MINT = "fRfKGCriduzDwSudCwpL7ySCEiboNuryhZDVJtr1a1C";
const MIGRATED_V2_MINT = SAMPLE_MIGRATED_MINT;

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

describe("live-token mainnet read", () => {
  it("loads the known public DBC mint without inventing missing holders", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }

    const loaded = await loadLiveToken({
      address: SAMPLE_LIVE_MINT,
      candleLimit: 5,
    });
    assert.equal(loaded.ok, true);
    if (!loaded.ok) {
      return;
    }

    const { snapshot, freshness } = loaded.value;
    assert.equal(snapshot.mint, SAMPLE_LIVE_MINT);
    assert.equal(snapshot.source, "mainnet");
    assert.equal(snapshot.quoteKind, "live");
    assert.equal(snapshot.pool.poolAddress, SAMPLE_LIVE_POOL);
    assert.equal(snapshot.pool.migrated, false);
    assert.equal(snapshot.pool.baseMint, SAMPLE_LIVE_MINT);
    assert.ok(snapshot.pool.sqrtPrice.length > 0);
    assert.ok(snapshot.decimals > 0);
    assert.ok(Number(snapshot.supply) > 0);
    assert.equal(
      snapshot.holders.every((holder) => holder.isPoolInventory === false),
      true,
    );
    assert.equal(
      snapshot.holders.some(
        (holder) =>
          holder.owner === "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
      ),
      false,
    );

    if (freshness.holders.status === "unknown") {
      assert.equal(snapshot.holders.length, 0);
    }
    if (freshness.candles.status === "unknown") {
      assert.equal(snapshot.candles.length, 0);
    } else {
      assert.ok(snapshot.candles.length > 0);
      for (const candle of snapshot.candles) {
        assert.ok(candle.t > 0);
        assert.ok(candle.close.length > 0);
      }
    }

    const enriched = await enrichLiveToken({
      address: SAMPLE_LIVE_MINT,
      candleLimit: 5,
    });
    assert.equal(enriched.ok, true);
    if (!enriched.ok) {
      return;
    }
    const full = enriched.value.snapshot;
    assert.equal(full.creator?.status, "known");
    assert.equal(
      full.creator?.wallet,
      "DtfLhjDinSS55ze1eirDuqMTtuhjuktbfcobwvzdpKa2",
    );
    assert.equal(full.creator?.source, "bags-api");
    assert.equal(full.creator?.holdingStatus, "zero");
    assert.equal(full.creator?.holdingAmount, "0");
    assert.equal(
      full.creator?.poolCreator,
      "BAGSB9TpGrZxQbEsrEznv5jXXdwyP6AXerN8aVRiAmcv",
    );
    assert.equal(
      full.holderGroups.find((group) => group.kind === "dev-bag")?.wallets?.[0]
        ?.owner,
      "DtfLhjDinSS55ze1eirDuqMTtuhjuktbfcobwvzdpKa2",
    );
    assert.equal(Array.isArray(full.suspectedBundles), true);
    for (const bundle of full.suspectedBundles ?? []) {
      assert.equal(bundle.label, "Suspected bundle");
      assert.ok(bundle.evidence.length > 0);
      assert.equal(
        bundle.wallets.some(
          (wallet) =>
            wallet.owner === "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
        ),
        false,
      );
    }
    assert.equal(
      full.creator?.evidence.some((line) =>
        line.includes("FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM"),
      ),
      false,
    );

    const polled = await pollLiveToken({ address: SAMPLE_LIVE_MINT });
    assert.equal(polled.ok, true);
    if (polled.ok) {
      assert.equal(typeof polled.value.cursor, "string");
      assert.equal(polled.value.snapshot.source, "mainnet");
    }
  });

  it("loads a non-Meteora mint instead of returning not-dbc", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }

    const usdc = await loadLiveToken({ address: USDC, candleLimit: 3 });
    assert.equal(usdc.ok, true);
    if (usdc.ok) {
      assert.notEqual(usdc.value.snapshot.quoteMethod, undefined);
      assert.equal(usdc.value.snapshot.mint, USDC);
    }

    const dammV1 = await loadLiveToken({ address: DAMM_V1_MINT, candleLimit: 3 });
    if (!dammV1.ok) {
      assert.notEqual(dammV1.error.code, "not-dbc");
    }
  });

  it("loads a migrated DAMM v2 successor when the curve has graduated", async (t) => {
    if (!(await networkAvailable())) {
      t.skip("mainnet RPC is unreachable");
      return;
    }

    const loaded = await loadLiveToken({
      address: MIGRATED_V2_MINT,
      candleLimit: 3,
    });
    assert.equal(loaded.ok, true);
    if (!loaded.ok) {
      return;
    }
    assert.equal(loaded.value.snapshot.pool.migrated, true);
    assert.ok(loaded.value.snapshot.pool.dammV2PoolAddress);
    assert.equal(
      loaded.value.snapshot.pool.poolAddress,
      loaded.value.snapshot.pool.dammV2PoolAddress,
    );
    assert.equal(loaded.value.snapshot.source, "mainnet");
    assert.ok(loaded.value.snapshot.pool.price.length > 0);

    const enriched = await enrichLiveToken({
      address: MIGRATED_V2_MINT,
      candleLimit: 3,
    });
    assert.equal(enriched.ok, true);
    if (!enriched.ok) {
      return;
    }
    const top = enriched.value.snapshot.holderGroups.find(
      (group) => group.kind === "top-holders",
    );
    assert.ok(top);
    assert.equal(
      top.wallets?.some(
        (wallet) =>
          wallet.owner === "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC",
      ),
      false,
    );
    assert.equal(
      enriched.value.snapshot.holderGroups.some(
        (group) => group.isPoolInventory && group.label === "DAMM vault",
      ),
      true,
    );
    for (const bundle of enriched.value.snapshot.suspectedBundles ?? []) {
      assert.equal(
        bundle.wallets.some(
          (wallet) =>
            wallet.owner === "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM",
        ),
        false,
      );
    }
  });
});
