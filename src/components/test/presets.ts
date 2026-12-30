import {
  ActivationType,
  BaseFeeMode,
  CollectFeeMode,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenDecimal,
  TokenType,
  buildCurve,
  buildCurveWithLiquidityWeights,
  convertToLamports,
  feeNumeratorToBps,
  getMigrationThresholdPrice,
  getPriceFromSqrtPrice,
  getQuoteFromInputAmount,
  getQuoteReserveFromNextSqrtPrice,
  validateConfigParameters,
  type BuildCurveParams,
  type BuildCurveWithLiquidityWeightsParams,
  type ConfigParameters,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getBaseFeeNumerator, liveCurve } from "@meteora-ag/dynamic-bonding-curve-sdk/math";
import { PublicKey } from "@solana/web3.js";
import { BN } from "@coral-xyz/anchor";
import { TOKEN_DECIMALS, TOKEN_SUPPLY } from "@/lib/contract";
import { PRESET_COPY } from "@/components/test/copy";
import type { CurvePoint, FeePoint, PresetPreview, TestPresetId } from "@/components/test/types";

const PLACEHOLDER_RECEIVER = new PublicKey("11111111111111111111111111111112");

const SHARED_TOKEN = {
  tokenType: TokenType.SPLToken,
  tokenBaseDecimal: TokenDecimal.SIX,
  tokenQuoteDecimal: TokenDecimal.NINE,
  tokenAuthorityOption: TokenAuthorityOption.Immutable,
  totalTokenSupply: 1_000_000_000,
  leftover: 0,
};

const SHARED_FEE = {
  dynamicFeeEnabled: false,
  collectFeeMode: CollectFeeMode.QuoteToken,
  creatorTradingFeePercentage: 100,
  poolCreationFee: 0,
  enableFirstSwapWithMinFee: false,
};

const SHARED_MIGRATION = {
  migrationOption: MigrationOption.MET_DAMM_V2,
  migrationFeeOption: MigrationFeeOption.FixedBps100,
  migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
};

const SHARED_LIQUIDITY = {
  partnerLiquidityPercentage: 0,
  partnerPermanentLockedLiquidityPercentage: 0,
  creatorLiquidityPercentage: 0,
  creatorPermanentLockedLiquidityPercentage: 100,
};

const SHARED_VESTING = {
  totalLockedVestingAmount: 0,
  numberOfVestingPeriod: 0,
  cliffUnlockAmount: 0,
  totalVestingDuration: 0,
  cliffDurationFromMigrationTime: 0,
};

export const TEST_PRESET_IDS: TestPresetId[] = ["simple", "anti-sniper", "steep", "layered"];

export function buildPresetConfig(id: TestPresetId): ConfigParameters {
  if (id === "layered") {
    const params: BuildCurveWithLiquidityWeightsParams = {
      token: { ...SHARED_TOKEN, leftover: 1_000_000 },
      fee: {
        ...SHARED_FEE,
        baseFeeParams: {
          baseFeeMode: BaseFeeMode.FeeSchedulerExponential,
          feeSchedulerParam: {
            startingFeeBps: 1000,
            endingFeeBps: 100,
            numberOfPeriod: 20,
            totalDuration: 40,
          },
        },
      },
      migration: SHARED_MIGRATION,
      liquidityDistribution: SHARED_LIQUIDITY,
      lockedVesting: SHARED_VESTING,
      activationType: ActivationType.Timestamp,
      initialMarketCap: 0.04,
      migrationMarketCap: 0.7,
      liquidityWeights: [1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14],
    };
    const config = buildCurveWithLiquidityWeights(params);
    validateConfigParameters({ ...config, leftoverReceiver: PLACEHOLDER_RECEIVER });
    return config;
  }

  const feeSchedulerParam =
    id === "anti-sniper"
      ? { startingFeeBps: 2000, endingFeeBps: 100, numberOfPeriod: 19, totalDuration: 38 }
      : id === "steep"
        ? { startingFeeBps: 200, endingFeeBps: 200, numberOfPeriod: 0, totalDuration: 0 }
        : { startingFeeBps: 100, endingFeeBps: 100, numberOfPeriod: 0, totalDuration: 0 };

  const params: BuildCurveParams = {
    token: SHARED_TOKEN,
    fee: {
      ...SHARED_FEE,
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam,
      },
    },
    migration: SHARED_MIGRATION,
    liquidityDistribution: SHARED_LIQUIDITY,
    lockedVesting: SHARED_VESTING,
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: id === "steep" ? 10 : 20,
    migrationQuoteThreshold: 0.2,
  };
  const config = buildCurve(params);
  validateConfigParameters({ ...config, leftoverReceiver: PLACEHOLDER_RECEIVER });
  return config;
}

export function sampleCurvePoints(config: {
  sqrtStartPrice: BN;
  migrationQuoteThreshold: BN;
  curve: { sqrtPrice: BN; liquidity: BN }[];
}): CurvePoint[] {
  const curve = liveCurve(config.curve);
  const endSqrt = getMigrationThresholdPrice(config.migrationQuoteThreshold, config.sqrtStartPrice, curve);
  const points: CurvePoint[] = [];
  const steps = 32;
  for (let i = 0; i <= steps; i += 1) {
    const sqrt = config.sqrtStartPrice.add(endSqrt.sub(config.sqrtStartPrice).muln(i).divn(steps));
    const price = getPriceFromSqrtPrice(sqrt, TokenDecimal.SIX, 9);
    const quote = getQuoteReserveFromNextSqrtPrice(sqrt, {
      curve,
      sqrtStartPrice: config.sqrtStartPrice,
    });
    points.push({
      quoteSol: lamportsToSolString(quote),
      priceSol: price.toString(),
    });
  }
  return points;
}

export function sampleFeePoints(config: ConfigParameters | {
  poolFees: {
    baseFee: {
      cliffFeeNumerator: BN | number;
      firstFactor: number;
      secondFactor: BN | number;
      thirdFactor: BN | number;
      baseFeeMode: number;
    };
  };
}): FeePoint[] {
  const base = config.poolFees.baseFee;
  const cliff = new BN(base.cliffFeeNumerator.toString());
  const frequency = new BN(base.secondFactor.toString());
  const reduction = new BN(base.thirdFactor.toString());
  const duration =
    frequency.isZero() || base.firstFactor === 0 ? 0 : frequency.toNumber() * base.firstFactor;
  const points: FeePoint[] = [];
  const last = Math.max(duration, 0);
  const step = last === 0 ? 1 : Math.max(frequency.toNumber(), 1);
  for (let seconds = 0; seconds <= last; seconds += step) {
    const numerator = getBaseFeeNumerator(
      cliff,
      base.firstFactor,
      frequency,
      reduction,
      base.baseFeeMode,
      new BN(seconds),
      new BN(0),
    );
    points.push({ seconds, feeBps: feeNumeratorToBps(numerator) });
  }
  if (points.length === 1) {
    points.push({ seconds: 1, feeBps: points[0].feeBps });
  }
  return points;
}

export function currentFeeBps(
  config: {
    poolFees: {
      baseFee: {
        cliffFeeNumerator: BN | number;
        firstFactor: number;
        secondFactor: BN | number;
        thirdFactor: BN | number;
        baseFeeMode: number;
      };
    };
  },
  currentPoint: BN,
  activationPoint: BN,
): number {
  const base = config.poolFees.baseFee;
  const numerator = getBaseFeeNumerator(
    new BN(base.cliffFeeNumerator.toString()),
    base.firstFactor,
    new BN(base.secondFactor.toString()),
    new BN(base.thirdFactor.toString()),
    base.baseFeeMode,
    currentPoint,
    activationPoint,
  );
  return feeNumeratorToBps(numerator);
}

export function feeSecondsLeft(
  config: {
    poolFees: {
      baseFee: {
        firstFactor: number;
        secondFactor: BN | number;
      };
    };
  },
  currentPoint: BN,
  activationPoint: BN,
): number | null {
  const frequency = Number(config.poolFees.baseFee.secondFactor.toString());
  const periods = config.poolFees.baseFee.firstFactor;
  if (frequency <= 0 || periods <= 0) return null;
  const duration = frequency * periods;
  const elapsed = Math.max(0, currentPoint.sub(activationPoint).toNumber());
  return Math.max(0, duration - elapsed);
}

export function buildPresetPreview(id: TestPresetId): PresetPreview {
  const config = buildPresetConfig(id);
  const copy = PRESET_COPY[id];
  const curvePoints = sampleCurvePoints(config);
  const feePoints = sampleFeePoints(config);
  const startPrice = getPriceFromSqrtPrice(config.sqrtStartPrice, TokenDecimal.SIX, 9);
  const curve = liveCurve(config.curve);
  const migrationSqrt = getMigrationThresholdPrice(
    config.migrationQuoteThreshold,
    config.sqrtStartPrice,
    curve,
  );
  const migrationPrice = getPriceFromSqrtPrice(migrationSqrt, TokenDecimal.SIX, 9);
  const quote = getQuoteFromInputAmount({
    config,
    swapBaseForQuote: false,
    amountIn: convertToLamports("0.01", 9),
    slippageBps: 100,
  }) as unknown as {
    tradingFee: BN;
    protocolFee: BN;
    referralFee?: BN;
    outputAmount: BN;
  };
  const startingFeeBps = feePoints[0]?.feeBps ?? 0;
  const endingFeeBps = feePoints[feePoints.length - 1]?.feeBps ?? startingFeeBps;
  const baseFee = config.poolFees.baseFee;
  const frequency = Number(baseFee.secondFactor.toString());
  const duration = frequency === 0 || baseFee.firstFactor === 0 ? 0 : frequency * baseFee.firstFactor;
  const feeMode =
    duration === 0 ? "fixed" : config.poolFees.baseFee.baseFeeMode === BaseFeeMode.FeeSchedulerExponential
      ? "exponential"
      : "linear";
  const grossFee = quote.tradingFee.add(quote.protocolFee).add(quote.referralFee ?? new BN(0));

  return {
    id,
    title: copy.title,
    line: copy.line,
    detail: copy.detail,
    feeSummary: copy.feeSummary,
    startingFeeBps,
    endingFeeBps,
    feeDurationSeconds: duration,
    feeMode,
    curveShape:
      curve.length === 1
        ? `Single segment, ${migrationPrice.div(startPrice).toFixed(0)}× price`
        : `${curve.length} segments, early discovery then later depth`,
    curvePoints,
    feePoints,
    startPriceSol: startPrice.toString(),
    migrationPriceSol: migrationPrice.toString(),
    priceMultiple: migrationPrice.div(startPrice).toFixed(2),
    graduationSol: lamportsToSolString(config.migrationQuoteThreshold),
    graduationLamports: config.migrationQuoteThreshold.toString(),
    supply: TOKEN_SUPPLY,
    decimals: TOKEN_DECIMALS,
    quotePreviewTokens: quote.outputAmount.toString(),
    quotePreviewFeeLamports: grossFee.toString(),
    sqrtStartPrice: config.sqrtStartPrice.toString(),
    curveLength: curve.length,
    cliffFeeNumerator: config.poolFees.baseFee.cliffFeeNumerator.toString(),
  };
}

export function allPresetPreviews(): PresetPreview[] {
  return TEST_PRESET_IDS.map((id) => buildPresetPreview(id));
}

export function matchPresetFromConfig(config: {
  sqrtStartPrice: BN;
  migrationQuoteThreshold: BN;
  curve: { sqrtPrice: BN; liquidity: BN }[];
  poolFees: { baseFee: { cliffFeeNumerator: BN | number } };
}): TestPresetId | null {
  const cliff = config.poolFees.baseFee.cliffFeeNumerator.toString();
  const threshold = config.migrationQuoteThreshold.toString();
  const start = config.sqrtStartPrice.toString();
  const points = liveCurve(config.curve).length;
  for (const id of TEST_PRESET_IDS) {
    const preview = buildPresetConfig(id);
    if (
      preview.poolFees.baseFee.cliffFeeNumerator.toString() === cliff &&
      preview.migrationQuoteThreshold.toString() === threshold &&
      preview.sqrtStartPrice.toString() === start &&
      liveCurve(preview.curve).length === points
    ) {
      return id;
    }
  }
  return null;
}

function lamportsToSolString(lamports: BN): string {
  const value = BigInt(lamports.toString());
  const whole = value / BigInt("1000000000");
  const fraction = (value % BigInt("1000000000")).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction === "" ? whole.toString() : `${whole.toString()}.${fraction}`;
}
