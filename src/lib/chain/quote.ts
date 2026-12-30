import "server-only";

import {
  ActivationType,
  SwapMode,
  TokenDecimal,
  feeNumeratorToBps,
  getCurrentPoint,
  getPriceFromSqrtPrice,
  getSwapQuoteTransferFees,
  type DynamicBondingCurveClient,
  type PoolConfig,
  type VirtualPool,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getBaseFeeNumerator } from "@meteora-ag/dynamic-bonding-curve-sdk/math";
import { BN } from "@coral-xyz/anchor";
import { PublicKey, type Connection } from "@solana/web3.js";
import { bnFromBigInt, bnToString } from "@/lib/chain/amounts";
import { ChainError } from "@/lib/chain/errors";
import type { Quote } from "@/lib/contract";

/** SDK 2.0.1 runtime fields. IdlTypes does not surface SwapResult2 members to callers. */
type ExactInQuote = {
  includedFeeInputAmount: BN;
  excludedFeeInputAmount: BN;
  amountLeft: BN;
  outputAmount: BN;
  nextSqrtPrice: BN;
  tradingFee: BN;
  protocolFee: BN;
  referralFee: BN;
  minimumAmountOut: BN;
  includedTransferFeeAmountIn: BN;
  excludedTransferFeeAmountOut: BN;
};

export type LiveQuote = Quote & {
  tradingFee: string;
  protocolFee: string;
  referralFee: string;
  grossFee: string;
  excludedFeeInputAmount: string;
  includedFeeInputAmount: string;
  nextSqrtPrice: string;
  priceSol: string;
  remainingQuoteCapacity: string;
  lifecycle: "trading" | "completed" | "migrated";
};

export async function quoteLiveSwap(params: {
  connection: Connection;
  client: DynamicBondingCurveClient;
  mint: PublicKey;
  swapBaseForQuote: boolean;
  amountIn: bigint;
  slippageBps: number;
}): Promise<LiveQuote> {
  const loaded = await loadPoolForMint(params.client, params.mint);
  const lifecycle = poolLifecycle(loaded.pool, loaded.config);
  if (lifecycle !== "trading") {
    throw new ChainError(
      409,
      lifecycle === "migrated"
        ? "This pool has migrated. Curve trading is closed."
        : "This curve is complete. Curve trading is closed.",
      "curve_closed",
    );
  }

  const currentPoint = await getCurrentPoint(
    params.connection,
    loaded.config.activationType as ActivationType,
  );
  const transferFees = await getSwapQuoteTransferFees(params.connection, loaded.config, {
    baseMint: params.mint,
  });

  let quote: ExactInQuote;
  try {
    quote = params.client.pool.swapQuote2({
      virtualPool: loaded.pool,
      config: loaded.config,
      swapBaseForQuote: params.swapBaseForQuote,
      swapMode: SwapMode.ExactIn,
      amountIn: bnFromBigInt(params.amountIn),
      slippageBps: params.slippageBps,
      hasReferral: false,
      eligibleForFirstSwapWithMinFee: false,
      currentPoint,
      ...transferFees,
    }) as ExactInQuote;
  } catch (error) {
    throw mapQuoteError(error, params.swapBaseForQuote);
  }

  if (!params.swapBaseForQuote) {
    const remaining = remainingCapacity(loaded.pool, loaded.config);
    const curveIn = BigInt(bnToString(quote.excludedFeeInputAmount));
    if (curveIn > remaining) {
      throw new ChainError(
        409,
        "This buy would exceed the remaining curve capacity. Try a smaller amount.",
        "curve_capacity",
      );
    }
  }

  const feeNumerator = getBaseFeeNumerator(
    loaded.config.poolFees.baseFee.cliffFeeNumerator,
    loaded.config.poolFees.baseFee.firstFactor,
    loaded.config.poolFees.baseFee.secondFactor,
    loaded.config.poolFees.baseFee.thirdFactor,
    loaded.config.poolFees.baseFee.baseFeeMode,
    currentPoint,
    loaded.pool.poolState.activationPoint,
  );
  const price = getPriceFromSqrtPrice(
    loaded.pool.poolState.sqrtPrice,
    TokenDecimal.SIX,
    9,
  );
  const nextPrice = getPriceFromSqrtPrice(quote.nextSqrtPrice, TokenDecimal.SIX, 9);
  const priceImpactBps = priceImpact(price.toString(), nextPrice.toString());
  const tradingFee = bnToString(quote.tradingFee);
  const protocolFee = bnToString(quote.protocolFee);
  const referralFee = bnToString(quote.referralFee);
  const grossFee = (BigInt(tradingFee) + BigInt(protocolFee) + BigInt(referralFee)).toString(10);
  const expiresAt = new Date(Date.now() + 15_000).toISOString();

  return {
    pool: loaded.poolAddress.toBase58(),
    config: loaded.pool.poolState.config.toBase58(),
    swapBaseForQuote: params.swapBaseForQuote,
    amountIn: params.amountIn.toString(10),
    amountOut: bnToString(quote.excludedTransferFeeAmountOut),
    minimumAmountOut: bnToString(quote.minimumAmountOut),
    feeBps: feeNumeratorToBps(feeNumerator),
    priceImpactBps,
    currentPoint: bnToString(currentPoint),
    expiresAt,
    tradingFee,
    protocolFee,
    referralFee,
    grossFee,
    excludedFeeInputAmount: bnToString(quote.excludedFeeInputAmount),
    includedFeeInputAmount: bnToString(quote.includedFeeInputAmount),
    nextSqrtPrice: bnToString(quote.nextSqrtPrice),
    priceSol: price.toString(),
    remainingQuoteCapacity: remainingCapacity(loaded.pool, loaded.config).toString(10),
    lifecycle,
  };
}

export async function loadPoolForMint(
  client: DynamicBondingCurveClient,
  mint: PublicKey,
): Promise<{
  poolAddress: PublicKey;
  pool: VirtualPool;
  config: PoolConfig;
}> {
  const found = await client.state.getPoolByBaseMint(mint);
  if (!found) {
    throw new ChainError(404, "No bonding-curve pool was found for this mint.", "pool_missing");
  }
  const pool = found.account;
  const config = await client.state.getPoolConfig(pool.poolState.config);
  if (!config) {
    throw new ChainError(404, "The pool config is no longer available on devnet.", "config_missing");
  }
  return { poolAddress: found.publicKey, pool, config };
}

export function poolLifecycle(
  pool: VirtualPool,
  config: PoolConfig,
): "trading" | "completed" | "migrated" {
  if (pool.poolState.isMigrated) {
    return "migrated";
  }
  if (BigInt(bnToString(pool.poolState.quoteReserve)) >= BigInt(bnToString(config.migrationQuoteThreshold))) {
    return "completed";
  }
  return "trading";
}

export function remainingCapacity(pool: VirtualPool, config: PoolConfig): bigint {
  const threshold = BigInt(bnToString(config.migrationQuoteThreshold));
  const reserve = BigInt(bnToString(pool.poolState.quoteReserve));
  return threshold > reserve ? threshold - reserve : BigInt(0);
}

function priceImpact(before: string, after: string): number | null {
  const start = Number(before);
  const end = Number(after);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === 0) {
    return null;
  }
  return Math.round((Math.abs(end - start) / start) * 10_000);
}

function mapQuoteError(error: unknown, selling: boolean): ChainError {
  const message = error instanceof Error ? error.message : "";
  if (/insufficient|capacity|completed|liquidity/i.test(message)) {
    return new ChainError(
      409,
      selling
        ? "This sell cannot be filled on the curve. Try a smaller amount."
        : "This buy would exceed the remaining curve capacity. Try a smaller amount.",
      "curve_capacity",
    );
  }
  return new ChainError(400, "The swap quote could not be computed from chain state.", "quote_failed");
}
