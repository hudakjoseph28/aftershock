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
  buildCurveWithMarketCap,
  type ConfigParameters,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { BN } from "@coral-xyz/anchor";
import type { LaunchConfig, Preset } from "./contract";
import { formatUiAmount } from "./amounts";
import { USDC_MINT, WSOL_MINT } from "./ids";

const ZERO_VESTING = {
  totalLockedVestingAmount: 0,
  numberOfVestingPeriod: 0,
  cliffUnlockAmount: 0,
  totalVestingDuration: 0,
  cliffDurationFromMigrationTime: 0,
};

const LOCK_ALL_CREATOR = {
  partnerLiquidityPercentage: 0,
  partnerPermanentLockedLiquidityPercentage: 0,
  creatorLiquidityPercentage: 0,
  creatorPermanentLockedLiquidityPercentage: 100,
};

function liveCurve(config: ConfigParameters) {
  return config.curve
    .filter((point) => !point.sqrtPrice.isZero() && !point.liquidity.isZero())
    .map((point) => ({
      sqrtPrice: point.sqrtPrice.toString(10),
      liquidity: point.liquidity.toString(10),
    }));
}

function feeScheduleFromConfig(
  config: ConfigParameters,
  mode: LaunchConfig["feeSchedule"]["mode"],
  startingFeeBps: number,
  endingFeeBps: number,
  durationSeconds: number,
  dynamicFeeEnabled: boolean,
): LaunchConfig["feeSchedule"] {
  const base = config.poolFees.baseFee;
  const periods = base.firstFactor;
  const frequency = Number(base.secondFactor.toString(10));
  const reduction = Number(base.thirdFactor.toString(10));
  const reductionFactor =
    mode === "linear"
      ? Math.round(reduction / 100_000)
      : mode === "exponential"
        ? reduction
        : 0;
  return {
    mode,
    startingFeeBps,
    endingFeeBps,
    durationSeconds: mode === "fixed" ? 0 : durationSeconds,
    periodFrequencySeconds: mode === "fixed" ? 0 : frequency,
    numberOfPeriods: mode === "fixed" ? 0 : periods,
    reductionFactor: mode === "fixed" ? 0 : reductionFactor,
    dynamicFeeEnabled,
  };
}

function toLaunchConfig(params: {
  id: string;
  name: string;
  ticker: string;
  quoteAsset: LaunchConfig["quoteAsset"];
  quoteMint: string;
  baseDecimals: number;
  quoteDecimals: number;
  totalSupply: number;
  leftover: number;
  percentageSupplyOnMigration: number;
  encoded: ConfigParameters;
  feeMode: LaunchConfig["feeSchedule"]["mode"];
  startingFeeBps: number;
  endingFeeBps: number;
  durationSeconds: number;
  dynamicFeeEnabled: boolean;
  creatorTradingFeePercentage: number;
  dammFeeBps: number;
}): LaunchConfig {
  const supplyAtoms =
    BigInt(params.totalSupply) * BigInt(10) ** BigInt(params.baseDecimals);
  const leftoverAtoms =
    BigInt(params.leftover) * BigInt(10) ** BigInt(params.baseDecimals);
  return {
    id: params.id,
    name: params.name,
    ticker: params.ticker,
    quoteAsset: params.quoteAsset,
    quoteMint: params.quoteMint,
    tokenProgram: "spl-token",
    baseDecimals: params.baseDecimals,
    quoteDecimals: params.quoteDecimals,
    totalSupply: formatUiAmount(supplyAtoms, params.baseDecimals),
    leftover: formatUiAmount(leftoverAtoms, params.baseDecimals),
    percentageSupplyOnMigration: params.percentageSupplyOnMigration,
    sqrtStartPrice: params.encoded.sqrtStartPrice.toString(10),
    curve: liveCurve(params.encoded),
    migrationQuoteThreshold: params.encoded.migrationQuoteThreshold.toString(10),
    feeSchedule: feeScheduleFromConfig(
      params.encoded,
      params.feeMode,
      params.startingFeeBps,
      params.endingFeeBps,
      params.durationSeconds,
      params.dynamicFeeEnabled,
    ),
    collectFeeMode: "quote",
    creatorTradingFeePercentage: params.creatorTradingFeePercentage,
    partnerTradingFeePercentage: 100 - params.creatorTradingFeePercentage,
    activation: "timestamp",
    migrationTarget: "damm-v2",
    dammFeeBps: params.dammFeeBps,
  };
}

function smallPractice(): Preset {
  const encoded = buildCurve({
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: TokenDecimal.SIX,
      tokenQuoteDecimal: 9,
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: 100,
          endingFeeBps: 100,
          numberOfPeriod: 0,
          totalDuration: 0,
        },
      },
      dynamicFeeEnabled: false,
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: 100,
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      migrationFeeOption: MigrationFeeOption.FixedBps100,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    },
    liquidityDistribution: LOCK_ALL_CREATOR,
    lockedVesting: ZERO_VESTING,
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: 20,
    migrationQuoteThreshold: 0.2,
  });
  return {
    id: "small-practice",
    name: "Small practice curve",
    summary:
      "About 0.2 SOL graduation, flat 1% fee. Same SOL buys a large supply share. Fast rehearsal.",
    role: "rehearsal",
    config: toLaunchConfig({
      id: "small-practice",
      name: "Small practice curve",
      ticker: "PRAC",
      quoteAsset: "SOL",
      quoteMint: WSOL_MINT,
      baseDecimals: 6,
      quoteDecimals: 9,
      totalSupply: 1_000_000_000,
      leftover: 0,
      percentageSupplyOnMigration: 20,
      encoded,
      feeMode: "fixed",
      startingFeeBps: 100,
      endingFeeBps: 100,
      durationSeconds: 0,
      dynamicFeeEnabled: false,
      creatorTradingFeePercentage: 100,
      dammFeeBps: 100,
    }),
  };
}

function bagsDefault(): Preset {
  const encoded = buildCurve({
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: TokenDecimal.NINE,
      tokenQuoteDecimal: 9,
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: 200,
          endingFeeBps: 200,
          numberOfPeriod: 0,
          totalDuration: 0,
        },
      },
      dynamicFeeEnabled: false,
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: 0,
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      migrationFeeOption: MigrationFeeOption.Customizable,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      migratedPoolFee: {
        collectFeeMode: 2,
        dynamicFee: 0,
        poolFeeBps: 200,
        compoundingFeeBps: 2500,
      },
    },
    liquidityDistribution: LOCK_ALL_CREATOR,
    lockedVesting: ZERO_VESTING,
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: 17,
    migrationQuoteThreshold: 85,
  });
  return {
    id: "bags-default",
    name: "Bags Default-like",
    summary:
      "About 85 SOL threshold, flat 2% fee, creator trading-fee percentage 0. Non-protocol share goes to the partner fee claimer.",
    role: "compare",
    config: toLaunchConfig({
      id: "bags-default",
      name: "Bags Default-like",
      ticker: "BAGS",
      quoteAsset: "SOL",
      quoteMint: WSOL_MINT,
      baseDecimals: 9,
      quoteDecimals: 9,
      totalSupply: 1_000_000_000,
      leftover: 0,
      percentageSupplyOnMigration: 17,
      encoded,
      feeMode: "fixed",
      startingFeeBps: 200,
      endingFeeBps: 200,
      durationSeconds: 0,
      dynamicFeeEnabled: false,
      creatorTradingFeePercentage: 0,
      dammFeeBps: 200,
    }),
  };
}

function believeLike(): Preset {
  const encoded = buildCurve({
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: TokenDecimal.NINE,
      tokenQuoteDecimal: 9,
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerExponential,
        feeSchedulerParam: {
          startingFeeBps: 5000,
          endingFeeBps: 200,
          numberOfPeriod: 150,
          totalDuration: 150,
        },
      },
      dynamicFeeEnabled: true,
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: 70,
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      migrationFeeOption: MigrationFeeOption.FixedBps200,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    },
    liquidityDistribution: {
      partnerLiquidityPercentage: 0,
      partnerPermanentLockedLiquidityPercentage: 30,
      creatorLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: 70,
    },
    lockedVesting: ZERO_VESTING,
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: 37,
    migrationQuoteThreshold: 202.838813819,
  });
  return {
    id: "believe-like",
    name: "Believe-like",
    summary:
      "About 202.84 SOL threshold, about 2.43x price path from the supply split, exponential fee. Creator percentage 70 is 56% of the gross fee after the protocol 20%. Dynamic fee is on and the volatility tracker advances with each simulated swap.",
    role: "compare",
    config: toLaunchConfig({
      id: "believe-like",
      name: "Believe-like",
      ticker: "BLV",
      quoteAsset: "SOL",
      quoteMint: WSOL_MINT,
      baseDecimals: 9,
      quoteDecimals: 9,
      totalSupply: 1_000_000_000,
      leftover: 0,
      percentageSupplyOnMigration: 37,
      encoded,
      feeMode: "exponential",
      startingFeeBps: 5000,
      endingFeeBps: 200,
      durationSeconds: 150,
      dynamicFeeEnabled: true,
      creatorTradingFeePercentage: 70,
      dammFeeBps: 200,
    }),
  };
}

function studioLike(): Preset {
  const encoded = buildCurveWithMarketCap({
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: TokenDecimal.SIX,
      tokenQuoteDecimal: 6,
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: 100,
          endingFeeBps: 100,
          numberOfPeriod: 0,
          totalDuration: 0,
        },
      },
      dynamicFeeEnabled: false,
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: 50,
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      migrationFeeOption: MigrationFeeOption.FixedBps100,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    },
    liquidityDistribution: LOCK_ALL_CREATOR,
    lockedVesting: ZERO_VESTING,
    activationType: ActivationType.Timestamp,
    initialMarketCap: 5000,
    migrationMarketCap: 75000,
  });
  const soldShare = 79;
  return {
    id: "studio-like",
    name: "Studio-like",
    summary:
      "Current meme shape: 5,000 to 75,000 USDC market cap, about 15.39k USDC raise, 79% / 21% supply, 1% fee.",
    role: "compare",
    config: toLaunchConfig({
      id: "studio-like",
      name: "Studio-like",
      ticker: "STUD",
      quoteAsset: "USDC",
      quoteMint: USDC_MINT,
      baseDecimals: 6,
      quoteDecimals: 6,
      totalSupply: 1_000_000_000,
      leftover: 0,
      percentageSupplyOnMigration: 100 - soldShare,
      encoded,
      feeMode: "fixed",
      startingFeeBps: 100,
      endingFeeBps: 100,
      durationSeconds: 0,
      dynamicFeeEnabled: false,
      creatorTradingFeePercentage: 50,
      dammFeeBps: 100,
    }),
  };
}

export const LAUNCH_PRESETS: Preset[] = [
  smallPractice(),
  bagsDefault(),
  believeLike(),
  studioLike(),
];

export function presetById(id: string): Preset | undefined {
  return LAUNCH_PRESETS.find((preset) => preset.id === id);
}

export function bn(value: string | number | BN): BN {
  return BN.isBN(value) ? value : new BN(value.toString(10), 10);
}
