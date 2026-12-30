import "server-only";

import {
  ActivationType,
  TokenDecimal,
  feeNumeratorToBps,
  getCurrentPoint,
  getPriceFromSqrtPrice,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getBaseFeeNumerator } from "@meteora-ag/dynamic-bonding-curve-sdk/math";
import { PublicKey } from "@solana/web3.js";
import { bnToString } from "@/lib/chain/amounts";
import { getDevnetClient } from "@/lib/chain/client";
import { ChainError } from "@/lib/chain/errors";
import { metadataUri } from "@/lib/chain/origin";
import { loadPoolForMint, poolLifecycle, remainingCapacity } from "@/lib/chain/quote";
import { getCoinByMint, listMintTransactions, toCoin, toIso } from "@/lib/chain/store";
import { parsePublicKey } from "@/lib/chain/validate";

export async function readCoin(mintRaw: string) {
  const mint = parsePublicKey(mintRaw, "mint");
  const { connection, client } = await getDevnetClient();
  const stored = await getCoinByMint(mint.toBase58());

  let poolAddress: PublicKey;
  try {
    const loaded = await loadPoolForMint(client, mint);
    poolAddress = loaded.poolAddress;
    const currentPoint = await getCurrentPoint(
      connection,
      loaded.config.activationType as ActivationType,
    );
    const feeNumerator = getBaseFeeNumerator(
      loaded.config.poolFees.baseFee.cliffFeeNumerator,
      loaded.config.poolFees.baseFee.firstFactor,
      loaded.config.poolFees.baseFee.secondFactor,
      loaded.config.poolFees.baseFee.thirdFactor,
      loaded.config.poolFees.baseFee.baseFeeMode,
      currentPoint,
      loaded.pool.poolState.activationPoint,
    );
    const progress = await client.state.getPoolQuoteTokenCurveProgress(poolAddress);
    let fees = null;
    try {
      const breakdown = await client.state.getPoolFeeBreakdown(poolAddress);
      fees = {
        creatorUnclaimedQuoteFee: bnToString(breakdown.creator.unclaimedQuoteFee),
        creatorClaimedQuoteFee: bnToString(breakdown.creator.claimedQuoteFee),
        creatorTotalQuoteFee: bnToString(breakdown.creator.totalQuoteFee),
      };
    } catch {
      fees = null;
    }
    const history = stored ? await listMintTransactions(mint.toBase58()) : [];
    return {
      coin: stored ? toCoin(stored) : null,
      mint: mint.toBase58(),
      pool: poolAddress.toBase58(),
      config: loaded.pool.poolState.config.toBase58(),
      creator: loaded.pool.poolState.creator.toBase58(),
      name: stored?.name ?? null,
      symbol: stored?.symbol ?? null,
      description: stored?.description ?? null,
      artworkPreset: stored?.artwork_preset ?? null,
      presetId: stored?.preset_id ?? null,
      metadataUri: stored ? metadataUri(stored.id) : null,
      priceSol: getPriceFromSqrtPrice(loaded.pool.poolState.sqrtPrice, TokenDecimal.SIX, 9).toString(),
      sqrtPrice: bnToString(loaded.pool.poolState.sqrtPrice),
      quoteReserve: bnToString(loaded.pool.poolState.quoteReserve),
      baseReserve: bnToString(loaded.pool.poolState.baseReserve),
      migrationQuoteThreshold: bnToString(loaded.config.migrationQuoteThreshold),
      remainingQuoteCapacity: remainingCapacity(loaded.pool, loaded.config).toString(10),
      progress,
      feeBps: feeNumeratorToBps(feeNumerator),
      currentPoint: bnToString(currentPoint),
      activationPoint: bnToString(loaded.pool.poolState.activationPoint),
      lifecycle: poolLifecycle(loaded.pool, loaded.config),
      fees,
      history: history.map((row) => ({
        signature: row.signature,
        kind: row.kind,
        status: row.status,
        createdAt: toIso(row.created_at),
      })),
    };
  } catch (error) {
    if (error instanceof ChainError && error.code === "pool_missing" && stored) {
      return {
        coin: toCoin({ ...stored, status: stored.status === "confirmed" ? "missing" : stored.status }),
        mint: stored.mint,
        pool: stored.pool,
        config: stored.config,
        creator: stored.creator,
        name: stored.name,
        symbol: stored.symbol,
        description: stored.description,
        artworkPreset: stored.artwork_preset,
        presetId: stored.preset_id,
        metadataUri: metadataUri(stored.id),
        lifecycle: "missing",
        history: [],
      };
    }
    throw error;
  }
}
