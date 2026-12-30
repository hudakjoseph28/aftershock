import {
  ActivationType,
  BaseFeeMode,
  CollectFeeMode,
  DynamicBondingCurveClient,
  SwapMode,
  TokenDecimal,
  feeNumeratorToBps,
  getDynamicFeeParams,
  getFeeSchedulerParams,
  getMigrationThresholdPrice,
  getPriceFromSqrtPrice,
  getBaseTokenForSwap,
  getQuoteReserveFromNextSqrtPrice,
  type PoolConfig,
  type VirtualPool,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getBaseFeeNumerator } from "@meteora-ag/dynamic-bonding-curve-sdk/math";
import { BN } from "@coral-xyz/anchor";
import { Connection } from "@solana/web3.js";
import type { LaunchConfig, TradeSide } from "./contract";
import { atomsToBigInt, formatPrice, formatUiAmount, impactBps } from "./amounts";
import { CURVE_POINTS } from "./ids";
import { errorMessage } from "./result";

export interface DbcQuoteConfig {
  poolFees: {
    baseFee: {
      cliffFeeNumerator: BN;
      firstFactor: number;
      secondFactor: BN;
      thirdFactor: BN;
      baseFeeMode: number;
    };
    dynamicFee: {
      initialized: number;
      binStep: number;
      variableFeeControl: number;
      binStepU128?: BN;
      filterPeriod?: number;
      decayPeriod?: number;
      reductionFactor?: number;
      maxVolatilityAccumulator?: number;
    };
  };
  collectFeeMode: number;
  sqrtStartPrice: BN;
  migrationQuoteThreshold: BN;
  migrationSqrtPrice: BN;
  curve: Array<{ sqrtPrice: BN; liquidity: BN }>;
  enableFirstSwapWithMinFee: number;
  quoteTokenFlag: number;
  transferFeeFlag: number;
  transferFeeBasisPoints: number;
}

export interface DbcVirtualPool {
  poolState: {
    sqrtPrice: BN;
    quoteReserve: BN;
    activationPoint: BN;
    hasSwap: number;
    volatilityTracker: {
      volatilityAccumulator: BN;
      volatilityReference?: BN;
      sqrtPriceReference?: BN;
      lastUpdateTimestamp?: BN;
    };
    baseReserve?: BN;
  };
}

export interface EngineQuote {
  amountIn: bigint;
  amountOut: bigint;
  amountLeft: bigint;
  feeGross: bigint;
  feeBps: number;
  nextSqrtPrice: BN;
  priceBefore: string;
  priceAfter: string;
  impactBps: number;
  quoteDelta: bigint;
  baseDelta: bigint;
  excludedFeeInput: bigint;
  includedFeeInput: bigint;
  outputAmount: bigint;
  tradingFee: bigint;
  protocolFee: bigint;
  referralFee: bigint;
  side: TradeSide;
}

const quoteClient = new DynamicBondingCurveClient(
  new Connection("http://127.0.0.1:8899"),
  "confirmed",
);

function bn(value: string | number | BN): BN {
  return BN.isBN(value) ? value : new BN(value.toString(10), 10);
}

function padCurve(
  curve: Array<{ sqrtPrice: BN; liquidity: BN }>,
): Array<{ sqrtPrice: BN; liquidity: BN }> {
  const points = curve.map((point) => ({
    sqrtPrice: bn(point.sqrtPrice),
    liquidity: bn(point.liquidity),
  }));
  while (points.length < CURVE_POINTS) {
    points.push({ sqrtPrice: new BN(0), liquidity: new BN(0) });
  }
  return points.slice(0, CURVE_POINTS);
}

export function tokenDecimal(decimals: number): TokenDecimal {
  if (decimals === 6) return TokenDecimal.SIX;
  if (decimals === 7) return TokenDecimal.SEVEN;
  if (decimals === 8) return TokenDecimal.EIGHT;
  if (decimals === 9) return TokenDecimal.NINE;
  throw new Error(`unsupported base decimals ${decimals}`);
}

export function launchToDbcConfig(launch: LaunchConfig): DbcQuoteConfig {
  const schedule = launch.feeSchedule;
  const mode =
    schedule.mode === "exponential"
      ? BaseFeeMode.FeeSchedulerExponential
      : BaseFeeMode.FeeSchedulerLinear;
  const periods = schedule.mode === "fixed" ? 0 : schedule.numberOfPeriods;
  const duration = schedule.mode === "fixed" ? 0 : schedule.durationSeconds;
  const baseFee = getFeeSchedulerParams(
    schedule.startingFeeBps,
    schedule.endingFeeBps,
    mode,
    periods,
    duration,
  );
  const dynamic = schedule.dynamicFeeEnabled
    ? getDynamicFeeParams(schedule.endingFeeBps)
    : null;
  const curve = padCurve(
    launch.curve.map((segment) => ({
      sqrtPrice: bn(segment.sqrtPrice),
      liquidity: bn(segment.liquidity),
    })),
  );
  const sqrtStartPrice = bn(launch.sqrtStartPrice);
  const migrationQuoteThreshold = bn(launch.migrationQuoteThreshold);
  return {
    poolFees: {
      baseFee: {
        cliffFeeNumerator: bn(baseFee.cliffFeeNumerator),
        firstFactor: baseFee.firstFactor,
        secondFactor: bn(baseFee.secondFactor),
        thirdFactor: bn(baseFee.thirdFactor),
        baseFeeMode: baseFee.baseFeeMode,
      },
      dynamicFee: dynamic
        ? {
            initialized: 1,
            binStep: dynamic.binStep,
            variableFeeControl: dynamic.variableFeeControl,
            binStepU128: bn(dynamic.binStepU128),
            filterPeriod: dynamic.filterPeriod,
            decayPeriod: dynamic.decayPeriod,
            reductionFactor: dynamic.reductionFactor,
            maxVolatilityAccumulator: dynamic.maxVolatilityAccumulator,
          }
        : { initialized: 0, binStep: 0, variableFeeControl: 0 },
    },
    collectFeeMode:
      launch.collectFeeMode === "output"
        ? CollectFeeMode.OutputToken
        : CollectFeeMode.QuoteToken,
    sqrtStartPrice,
    migrationQuoteThreshold,
    migrationSqrtPrice: getMigrationThresholdPrice(
      migrationQuoteThreshold,
      sqrtStartPrice,
      curve,
    ),
    curve,
    enableFirstSwapWithMinFee: 0,
    quoteTokenFlag: 0,
    transferFeeFlag: launch.tokenProgram === "token-2022" ? 1 : 0,
    transferFeeBasisPoints: 0,
  };
}

export function poolConfigFromLive(config: PoolConfig): DbcQuoteConfig {
  return {
    poolFees: {
      baseFee: {
        cliffFeeNumerator: bn(config.poolFees.baseFee.cliffFeeNumerator),
        firstFactor: config.poolFees.baseFee.firstFactor,
        secondFactor: bn(config.poolFees.baseFee.secondFactor),
        thirdFactor: bn(config.poolFees.baseFee.thirdFactor),
        baseFeeMode: config.poolFees.baseFee.baseFeeMode,
      },
      dynamicFee: {
        initialized: config.poolFees.dynamicFee.initialized,
        binStep: config.poolFees.dynamicFee.binStep,
        variableFeeControl: config.poolFees.dynamicFee.variableFeeControl,
        binStepU128: bn(config.poolFees.dynamicFee.binStepU128 ?? 0),
        filterPeriod: config.poolFees.dynamicFee.filterPeriod,
        decayPeriod: config.poolFees.dynamicFee.decayPeriod,
        reductionFactor: config.poolFees.dynamicFee.reductionFactor,
        maxVolatilityAccumulator:
          config.poolFees.dynamicFee.maxVolatilityAccumulator,
      },
    },
    collectFeeMode: config.collectFeeMode,
    sqrtStartPrice: bn(config.sqrtStartPrice),
    migrationQuoteThreshold: bn(config.migrationQuoteThreshold),
    migrationSqrtPrice: bn(config.migrationSqrtPrice),
    curve: padCurve(config.curve),
    enableFirstSwapWithMinFee: config.enableFirstSwapWithMinFee,
    quoteTokenFlag: config.quoteTokenFlag,
    transferFeeFlag: config.transferFeeFlag,
    transferFeeBasisPoints: config.transferFeeBasisPoints,
  };
}

export function initialDbcPool(config: DbcQuoteConfig): DbcVirtualPool {
  return {
    poolState: {
      sqrtPrice: bn(config.sqrtStartPrice),
      quoteReserve: new BN(0),
      activationPoint: new BN(0),
      hasSwap: 0,
      volatilityTracker: {
        volatilityAccumulator: new BN(0),
        volatilityReference: new BN(0),
        sqrtPriceReference: new BN(0),
        lastUpdateTimestamp: new BN(0),
      },
      baseReserve: getBaseTokenForSwap(
        bn(config.sqrtStartPrice),
        bn(config.migrationSqrtPrice),
        config.curve,
      ),
    },
  };
}

export function liveDbcPool(pool: VirtualPool): DbcVirtualPool {
  return {
    poolState: {
      sqrtPrice: bn(pool.poolState.sqrtPrice),
      quoteReserve: bn(pool.poolState.quoteReserve),
      activationPoint: bn(pool.poolState.activationPoint),
      hasSwap: pool.poolState.hasSwap,
      volatilityTracker: {
        volatilityAccumulator: bn(
          pool.poolState.volatilityTracker.volatilityAccumulator,
        ),
        volatilityReference: bn(
          pool.poolState.volatilityTracker.volatilityReference ?? 0,
        ),
        sqrtPriceReference: bn(
          pool.poolState.volatilityTracker.sqrtPriceReference ?? 0,
        ),
        lastUpdateTimestamp: bn(
          pool.poolState.volatilityTracker.lastUpdateTimestamp ?? 0,
        ),
      },
      baseReserve: bn(pool.poolState.baseReserve),
    },
  };
}

export function dbcPrice(
  sqrtPrice: BN,
  baseDecimals: number,
  quoteDecimals: number,
): string {
  return formatPrice(
    getPriceFromSqrtPrice(sqrtPrice, tokenDecimal(baseDecimals), quoteDecimals),
  );
}

export function dbcFeeBps(
  config: DbcQuoteConfig,
  pool: DbcVirtualPool,
  currentPoint: BN,
): number {
  const numerator = getBaseFeeNumerator(
    config.poolFees.baseFee.cliffFeeNumerator,
    config.poolFees.baseFee.firstFactor,
    config.poolFees.baseFee.secondFactor,
    config.poolFees.baseFee.thirdFactor,
    config.poolFees.baseFee.baseFeeMode,
    currentPoint,
    pool.poolState.activationPoint,
  );
  return feeNumeratorToBps(numerator);
}

export function quoteDbcSwap(params: {
  pool: DbcVirtualPool;
  config: DbcQuoteConfig;
  side: TradeSide;
  amountIn: bigint;
  currentPoint: BN;
  baseDecimals: number;
  quoteDecimals: number;
  partialFill?: boolean;
  swapMode?: number;
  hasReferral?: boolean;
  amountOut?: bigint;
}): EngineQuote {
  const priceBefore = dbcPrice(
    params.pool.poolState.sqrtPrice,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const swapBaseForQuote = params.side === "sell";
  const swapMode =
    params.swapMode ??
    (params.partialFill ? SwapMode.PartialFill : SwapMode.ExactIn);
  const firstSwap =
    params.config.enableFirstSwapWithMinFee === 1 &&
    params.pool.poolState.hasSwap === 0;
  let quote;
  try {
    quote = quoteClient.pool.swapQuote2({
      virtualPool: params.pool as unknown as VirtualPool,
      config: params.config as unknown as PoolConfig,
      swapBaseForQuote,
      slippageBps: 0,
      hasReferral: params.hasReferral ?? false,
      eligibleForFirstSwapWithMinFee: firstSwap,
      currentPoint: params.currentPoint,
      swapMode,
      ...(swapMode === SwapMode.ExactOut
        ? { amountOut: bn((params.amountOut ?? params.amountIn).toString(10)) }
        : { amountIn: bn(params.amountIn.toString(10)) }),
    });
  } catch (error) {
    throw new Error(errorMessage(error));
  }
  const includedIn = atomsToBigInt(quote.includedTransferFeeAmountIn);
  const reportedLeft = atomsToBigInt(quote.amountLeft);
  // Partial-fill amountLeft is fee-adjusted, so leftover input is the
  // requested amount minus the included amount the curve actually consumed.
  const amountInUsed =
    params.partialFill && includedIn > BigInt(0) && includedIn <= params.amountIn
      ? includedIn
      : includedIn - reportedLeft;
  const amountLeft =
    params.partialFill && params.amountIn > amountInUsed
      ? params.amountIn - amountInUsed
      : reportedLeft;
  const amountOut = atomsToBigInt(quote.excludedTransferFeeAmountOut);
  const feeGross =
    atomsToBigInt(quote.tradingFee) +
    atomsToBigInt(quote.protocolFee) +
    atomsToBigInt(quote.referralFee);
  const nextSqrtPrice = bn(quote.nextSqrtPrice);
  const priceAfter = dbcPrice(
    nextSqrtPrice,
    params.baseDecimals,
    params.quoteDecimals,
  );
  const buy = params.side === "buy";
  return {
    amountIn: amountInUsed > BigInt(0) ? amountInUsed : params.amountIn,
    amountOut,
    amountLeft,
    feeGross,
    feeBps: dbcFeeBps(params.config, params.pool, params.currentPoint),
    nextSqrtPrice,
    priceBefore,
    priceAfter,
    impactBps: impactBps(priceBefore, priceAfter),
    quoteDelta: buy
      ? atomsToBigInt(quote.excludedFeeInputAmount)
      : -amountOut,
    baseDelta: buy ? -amountOut : amountInUsed,
    excludedFeeInput: atomsToBigInt(quote.excludedFeeInputAmount),
    includedFeeInput: atomsToBigInt(quote.includedFeeInputAmount),
    outputAmount: atomsToBigInt(quote.outputAmount),
    tradingFee: atomsToBigInt(quote.tradingFee),
    protocolFee: atomsToBigInt(quote.protocolFee),
    referralFee: atomsToBigInt(quote.referralFee),
    side: params.side,
  };
}

const ONE_Q64 = new BN(1).ushln(64);
const BASIS_POINT_MAX = new BN(10_000);

function trackerBn(value: BN | undefined): BN {
  return value ? bn(value) : new BN(0);
}

function binStepU128(config: DbcQuoteConfig): BN {
  if (config.poolFees.dynamicFee.binStepU128) {
    return bn(config.poolFees.dynamicFee.binStepU128);
  }
  return new BN(config.poolFees.dynamicFee.binStep).ushln(64).divn(10_000);
}

function deltaBinId(binStep: BN, sqrtA: BN, sqrtB: BN): BN {
  if (binStep.isZero() || sqrtA.isZero() || sqrtB.isZero()) return new BN(0);
  const upper = sqrtA.gt(sqrtB) ? sqrtA : sqrtB;
  const lower = sqrtA.gt(sqrtB) ? sqrtB : sqrtA;
  const priceRatio = upper.ushln(64).div(lower);
  if (priceRatio.lt(ONE_Q64)) return new BN(0);
  return priceRatio.sub(ONE_Q64).div(binStep).muln(2);
}

export function prepareDbcSwap(
  pool: DbcVirtualPool,
  config: DbcQuoteConfig,
  currentTimestamp: BN,
): void {
  if (config.poolFees.dynamicFee.initialized === 0) return;
  const tracker = pool.poolState.volatilityTracker;
  const last = trackerBn(tracker.lastUpdateTimestamp);
  const elapsed = currentTimestamp.gt(last)
    ? currentTimestamp.sub(last)
    : new BN(0);
  const filterPeriod = config.poolFees.dynamicFee.filterPeriod ?? 0;
  const decayPeriod = config.poolFees.dynamicFee.decayPeriod ?? 0;
  if (elapsed.gten(filterPeriod)) {
    tracker.sqrtPriceReference = bn(pool.poolState.sqrtPrice);
    if (elapsed.ltn(decayPeriod)) {
      const reduction = config.poolFees.dynamicFee.reductionFactor ?? 0;
      tracker.volatilityReference = trackerBn(tracker.volatilityAccumulator)
        .muln(reduction)
        .div(BASIS_POINT_MAX);
    } else {
      tracker.volatilityReference = new BN(0);
    }
  }
}

export function applyDbcQuote(
  pool: DbcVirtualPool,
  config: DbcQuoteConfig,
  quote: EngineQuote,
  currentTimestamp?: BN,
): void {
  const oldSqrt = bn(pool.poolState.sqrtPrice);
  pool.poolState.sqrtPrice = bn(quote.nextSqrtPrice);
  const feesOnInput =
    config.collectFeeMode === 0 ? quote.side === "buy" : false;
  const actualOutput = feesOnInput
    ? bn(quote.outputAmount.toString(10))
    : bn(quote.outputAmount.toString(10))
        .add(bn(quote.tradingFee.toString(10)))
        .add(bn(quote.protocolFee.toString(10)))
        .add(bn(quote.referralFee.toString(10)));
  const actualInput = bn(quote.excludedFeeInput.toString(10));
  if (pool.poolState.baseReserve) {
    if (quote.side === "sell") {
      pool.poolState.baseReserve = bn(pool.poolState.baseReserve).add(actualInput);
      pool.poolState.quoteReserve = bn(pool.poolState.quoteReserve).sub(actualOutput);
    } else {
      pool.poolState.quoteReserve = bn(pool.poolState.quoteReserve).add(actualInput);
      pool.poolState.baseReserve = bn(pool.poolState.baseReserve).sub(actualOutput);
    }
  } else {
    pool.poolState.quoteReserve = getQuoteReserveFromNextSqrtPrice(
      pool.poolState.sqrtPrice,
      config as unknown as PoolConfig,
    );
  }
  if (config.poolFees.dynamicFee.initialized !== 0) {
    const tracker = pool.poolState.volatilityTracker;
    const delta = deltaBinId(
      binStepU128(config),
      pool.poolState.sqrtPrice,
      trackerBn(tracker.sqrtPriceReference),
    );
    const nextAccumulator = trackerBn(tracker.volatilityReference).add(
      delta.mul(BASIS_POINT_MAX),
    );
    const max = config.poolFees.dynamicFee.maxVolatilityAccumulator;
    tracker.volatilityAccumulator =
      max !== undefined && nextAccumulator.gtn(max)
        ? new BN(max)
        : nextAccumulator;
    const crossed = deltaBinId(binStepU128(config), oldSqrt, pool.poolState.sqrtPrice);
    if (crossed.gtn(0) && currentTimestamp) {
      tracker.lastUpdateTimestamp = bn(currentTimestamp);
    }
  }
  pool.poolState.hasSwap = 1;
}

export function dbcCurveComplete(
  pool: DbcVirtualPool,
  config: DbcQuoteConfig,
): boolean {
  return pool.poolState.quoteReserve.gte(config.migrationQuoteThreshold);
}

export function dbcProgressBps(
  pool: DbcVirtualPool,
  config: DbcQuoteConfig,
): number {
  const threshold = atomsToBigInt(config.migrationQuoteThreshold);
  if (threshold === BigInt(0)) return 0;
  const reserve = atomsToBigInt(pool.poolState.quoteReserve);
  const bps = Number((reserve * BigInt(10_000)) / threshold);
  return Math.max(0, Math.min(10_000, bps));
}

export function formatQuoteReserve(
  pool: DbcVirtualPool,
  quoteDecimals: number,
): string {
  return formatUiAmount(atomsToBigInt(pool.poolState.quoteReserve), quoteDecimals);
}

export function activationTypeOf(
  activation: LaunchConfig["activation"],
): ActivationType {
  return activation === "slot" ? ActivationType.Slot : ActivationType.Timestamp;
}
