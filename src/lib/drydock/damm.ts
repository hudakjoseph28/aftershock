import {
  ActivationType,
  BaseFeeMode,
  CollectFeeMode,
  CpAmm,
  MAX_SQRT_PRICE,
  MIN_SQRT_PRICE,
  Rounding,
  SwapMode,
  TradeDirection,
  applySwapResult,
  getAmountAFromLiquidityDelta,
  getAmountBFromLiquidityDelta,
  getFeeMode,
  getFeeTimeSchedulerParams,
  getLiquidityDeltaFromAmountA,
  getLiquidityDeltaFromAmountB,
  getPriceFromSqrtPrice,
  type PoolState,
} from "@meteora-ag/cp-amm-sdk";
import {
  MigrationOption,
  PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS,
  getMigrationBaseToken,
  getMigrationQuoteAmountFromThreshold,
  getProtocolMigrationFee,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { BN } from "@coral-xyz/anchor";
import { Connection, PublicKey } from "@solana/web3.js";
import type { TradeSide } from "./contract";
import { atomsToBigInt, formatPrice, impactBps } from "./amounts";
import { DBC_POOL_AUTHORITY } from "./ids";
import type { EngineQuote } from "./dbc";
import { errorMessage } from "./result";

const dammClient = new CpAmm(new Connection("http://127.0.0.1:8899"));

function bn(value: string | number | BN | bigint): BN {
  return BN.isBN(value) ? value : new BN(value.toString(10), 10);
}

function padFeeData(data: number[] | Buffer): number[] {
  const bytes = Array.from(data);
  while (bytes.length < 32) bytes.push(0);
  return bytes.slice(0, 32);
}

function dummyKey(): PublicKey {
  return new PublicKey(DBC_POOL_AUTHORITY);
}

export function dammPrice(
  sqrtPrice: BN,
  baseDecimals: number,
  quoteDecimals: number,
): string {
  return formatPrice(getPriceFromSqrtPrice(sqrtPrice, baseDecimals, quoteDecimals));
}

export function openDammPool(params: {
  migrationQuoteThreshold: string;
  dammFeeBps: number;
  migrationSqrtPrice: BN;
  baseMint: string;
  quoteMint: string;
  compounding: boolean;
}): PoolState {
  const quoteAmount = getMigrationQuoteAmountFromThreshold(
    bn(params.migrationQuoteThreshold),
    0,
  );
  const baseAmount = getMigrationBaseToken(
    quoteAmount,
    params.migrationSqrtPrice,
    MigrationOption.MET_DAMM_V2,
    params.compounding ? 2 : 1,
  );
  const [baseFeeAtoms, quoteFeeAtoms] = getProtocolMigrationFee(
    baseAmount,
    quoteAmount,
    params.migrationSqrtPrice,
    PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS,
    MigrationOption.MET_DAMM_V2,
    params.compounding ? 2 : 1,
  );
  const depositedBase = baseAmount.sub(baseFeeAtoms);
  const depositedQuote = quoteAmount.sub(quoteFeeAtoms);
  const collectFeeMode = params.compounding
    ? CollectFeeMode.Compounding
    : CollectFeeMode.OnlyB;
  const sqrtMin = params.compounding ? new BN(0) : MIN_SQRT_PRICE;
  const sqrtMax = params.compounding
    ? new BN("340282366920938463463374607431768211455")
    : MAX_SQRT_PRICE;
  const liqA = getLiquidityDeltaFromAmountA(
    depositedBase,
    params.migrationSqrtPrice,
    sqrtMax,
    collectFeeMode,
  );
  const liqB = getLiquidityDeltaFromAmountB(
    depositedQuote,
    sqrtMin,
    params.migrationSqrtPrice,
    collectFeeMode,
  );
  const liquidity = BN.min(liqA, liqB);
  const tokenAAmount = getAmountAFromLiquidityDelta(
    params.migrationSqrtPrice,
    sqrtMax,
    liquidity,
    Rounding.Down,
    collectFeeMode,
    depositedBase,
    liquidity,
  );
  const tokenBAmount = getAmountBFromLiquidityDelta(
    sqrtMin,
    params.migrationSqrtPrice,
    liquidity,
    Rounding.Down,
    collectFeeMode,
    depositedQuote,
    liquidity,
  );
  const baseFee = getFeeTimeSchedulerParams(
    params.dammFeeBps,
    params.dammFeeBps,
    BaseFeeMode.FeeTimeSchedulerLinear,
    0,
    0,
  );
  const key = dummyKey();
  const pool = {
    poolFees: {
      baseFee: {
        baseFeeInfo: { data: padFeeData(baseFee.data) },
        padding1: new BN(0),
      },
      protocolFeePercent: 20,
      padding0: 0,
      referralFeePercent: 20,
      compoundingFeeBps: params.compounding ? 2500 : 0,
      dynamicFee: {
        initialized: 0,
        padding: Array(7).fill(0),
        maxVolatilityAccumulator: 0,
        variableFeeControl: 0,
        binStep: 0,
        filterPeriod: 0,
        decayPeriod: 0,
        reductionFactor: 0,
        lastUpdateTimestamp: new BN(0),
        binStepU128: new BN(0),
        sqrtPriceReference: new BN(0),
        volatilityAccumulator: new BN(0),
        volatilityReference: new BN(0),
      },
      initSqrtPrice: bn(params.migrationSqrtPrice),
    },
    tokenAMint: new PublicKey(params.baseMint),
    tokenBMint: new PublicKey(params.quoteMint),
    tokenAVault: key,
    tokenBVault: key,
    whitelistedVault: key,
    partner: key,
    liquidity,
    padding0: new BN(0),
    protocolAFee: new BN(0),
    protocolBFee: new BN(0),
    partnerAFee: new BN(0),
    partnerBFee: new BN(0),
    sqrtMinPrice: sqrtMin,
    sqrtMaxPrice: sqrtMax,
    sqrtPrice: bn(params.migrationSqrtPrice),
    activationPoint: new BN(0),
    activationType: ActivationType.Timestamp,
    poolStatus: 0,
    tokenAFlag: 0,
    tokenBFlag: 0,
    collectFeeMode,
    poolType: 1,
    feeVersion: 1,
    padding1: 0,
    feeAPerLiquidity: [new BN(0), new BN(0)],
    feeBPerLiquidity: [new BN(0), new BN(0)],
    permanentLockLiquidity: liquidity,
    metrics: {
      totalLpAFee: new BN(0),
      totalLpBFee: new BN(0),
      totalProtocolAFee: new BN(0),
      totalProtocolBFee: new BN(0),
      totalPartnerAFee: new BN(0),
      totalPartnerBFee: new BN(0),
      totalPosition: new BN(0),
      padding: new BN(0),
    },
    creator: key,
    padding2: [new BN(0), new BN(0), new BN(0), new BN(0), new BN(0), new BN(0)],
    rewardInfos: [],
    tokenAAmount,
    tokenBAmount,
    layoutVersion: 1,
  };
  return pool as unknown as PoolState;
}

export function cloneDammPool(pool: PoolState): PoolState {
  return {
    ...pool,
    liquidity: bn(pool.liquidity),
    sqrtPrice: bn(pool.sqrtPrice),
    sqrtMinPrice: bn(pool.sqrtMinPrice),
    sqrtMaxPrice: bn(pool.sqrtMaxPrice),
    tokenAAmount: bn(pool.tokenAAmount),
    tokenBAmount: bn(pool.tokenBAmount),
    activationPoint: bn(pool.activationPoint),
    poolFees: {
      ...pool.poolFees,
      initSqrtPrice: bn(pool.poolFees.initSqrtPrice),
      dynamicFee: { ...pool.poolFees.dynamicFee },
      baseFee: {
        ...pool.poolFees.baseFee,
        baseFeeInfo: {
          data: Array.from(pool.poolFees.baseFee.baseFeeInfo.data),
        },
      },
    },
  };
}

export function quoteDammSwap(params: {
  pool: PoolState;
  side: TradeSide;
  amountIn: bigint;
  currentPoint: BN;
  baseDecimals: number;
  quoteDecimals: number;
}): EngineQuote & { raw: ReturnType<CpAmm["getQuote2"]> } {
  const priceBefore = dammPrice(
    params.pool.sqrtPrice,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const inputMint =
    params.side === "buy" ? params.pool.tokenBMint : params.pool.tokenAMint;
  let quote;
  try {
    quote = dammClient.getQuote2({
      inputTokenMint: inputMint,
      slippage: 0,
      currentPoint: params.currentPoint,
      poolState: params.pool,
      tokenADecimal: params.baseDecimals,
      tokenBDecimal: params.quoteDecimals,
      hasReferral: false,
      swapMode: SwapMode.ExactIn,
      amountIn: bn(params.amountIn),
    });
  } catch (error) {
    throw new Error(errorMessage(error));
  }
  const amountOut = atomsToBigInt(quote.outputAmount);
  const feeGross =
    atomsToBigInt(quote.claimingFee) +
    atomsToBigInt(quote.compoundingFee) +
    atomsToBigInt(quote.protocolFee) +
    atomsToBigInt(quote.referralFee);
  const nextSqrtPrice = bn(quote.nextSqrtPrice);
  const priceAfter = dammPrice(
    nextSqrtPrice,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const buy = params.side === "buy";
  const feeBps = params.pool.collectFeeMode === CollectFeeMode.Compounding
    ? Math.round(
        Number(
          (
            (feeGross * BigInt(10_000)) /
            (params.amountIn === BigInt(0) ? BigInt(1) : params.amountIn)
          ).toString(),
        ),
      )
    : 0;
  return {
    amountIn: params.amountIn,
    amountOut,
    amountLeft: atomsToBigInt(quote.amountLeft ?? new BN(0)),
    feeGross,
    feeBps: feeBps || estimateDammFeeBps(params.pool, params.currentPoint),
    nextSqrtPrice,
    priceBefore,
    priceAfter,
    impactBps: impactBps(priceBefore, priceAfter),
    quoteDelta: buy ? params.amountIn : -amountOut,
    baseDelta: buy ? -amountOut : params.amountIn,
    excludedFeeInput: atomsToBigInt(quote.excludedFeeInputAmount),
    includedFeeInput: params.amountIn,
    outputAmount: amountOut,
    tradingFee: atomsToBigInt(quote.claimingFee),
    protocolFee: atomsToBigInt(quote.protocolFee),
    referralFee: atomsToBigInt(quote.referralFee),
    side: params.side,
    raw: quote,
  };
}

function estimateDammFeeBps(pool: PoolState, currentPoint: BN): number {
  try {
    const quote = dammClient.getQuote2({
      inputTokenMint: pool.tokenBMint,
      slippage: 0,
      currentPoint,
      poolState: pool,
      tokenADecimal: 9,
      tokenBDecimal: 9,
      hasReferral: false,
      swapMode: SwapMode.ExactIn,
      amountIn: new BN(1_000_000_000),
    });
    const fee =
      atomsToBigInt(quote.claimingFee) +
      atomsToBigInt(quote.compoundingFee) +
      atomsToBigInt(quote.protocolFee) +
      atomsToBigInt(quote.referralFee);
    return Number((fee * BigInt(10_000)) / BigInt(1_000_000_000));
  } catch {
    return 0;
  }
}

export function applyDammQuote(
  pool: PoolState,
  quoteResult: {
    nextSqrtPrice: BN;
    excludedFeeInputAmount: BN;
    outputAmount: BN;
    includedFeeInputAmount: BN;
    claimingFee: BN;
    compoundingFee: BN;
    protocolFee: BN;
    referralFee: BN;
    amountLeft: BN;
  },
  side: TradeSide,
): void {
  const tradeDirection = side === "sell" ? TradeDirection.AtoB : TradeDirection.BtoA;
  const feeMode = getFeeMode(pool.collectFeeMode, tradeDirection, false);
  const next = applySwapResult(pool, quoteResult as never, feeMode, tradeDirection);
  pool.sqrtPrice = bn(next);
  if (pool.collectFeeMode === CollectFeeMode.Compounding) {
    const tradingFee = quoteResult.claimingFee.add(quoteResult.compoundingFee);
    const includedFeeOutput = feeMode.feesOnInput
      ? quoteResult.outputAmount
      : quoteResult.outputAmount
          .add(tradingFee)
          .add(quoteResult.protocolFee)
          .add(quoteResult.referralFee);
    if (tradeDirection === TradeDirection.AtoB) {
      pool.tokenAAmount = pool.tokenAAmount.add(quoteResult.excludedFeeInputAmount);
      pool.tokenBAmount = pool.tokenBAmount
        .sub(includedFeeOutput)
        .add(quoteResult.compoundingFee);
    } else {
      pool.tokenBAmount = pool.tokenBAmount
        .add(quoteResult.excludedFeeInputAmount)
        .add(quoteResult.compoundingFee);
      pool.tokenAAmount = pool.tokenAAmount.sub(includedFeeOutput);
    }
  } else {
    pool.tokenAAmount = getAmountAFromLiquidityDelta(
      pool.sqrtPrice,
      pool.sqrtMaxPrice,
      pool.liquidity,
      Rounding.Down,
      pool.collectFeeMode,
    );
    pool.tokenBAmount = getAmountBFromLiquidityDelta(
      pool.sqrtMinPrice,
      pool.sqrtPrice,
      pool.liquidity,
      Rounding.Down,
      pool.collectFeeMode,
    );
  }
}

export function dammQuoteReserve(pool: PoolState, quoteDecimals: number): bigint {
  void quoteDecimals;
  return atomsToBigInt(pool.tokenBAmount);
}

export function dammBaseReserve(pool: PoolState): bigint {
  return atomsToBigInt(pool.tokenAAmount);
}
