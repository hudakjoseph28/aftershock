import { BN } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { formatUiAmount } from "@/lib/drydock/amounts";
import {
  liveDbcPool,
  poolConfigFromLive,
  type DbcQuoteConfig,
  type DbcVirtualPool,
} from "@/lib/drydock/dbc";
import { cloneDammPool, dammQuoteReserve } from "@/lib/drydock/damm";
import {
  cloneSession,
  currentPrice,
  executeTrade,
  type SimSession,
} from "@/lib/drydock/session";
import { pickQuoteMethod } from "@/lib/live-token/amm-quote";
import { getDammClient, getDbcClient } from "@/lib/live-token/clients";
import {
  DAMM_V2_PROGRAM_ID,
  DBC_PROGRAM_ID,
  USDC_MINT,
  WRAPPED_SOL_MINT,
} from "@/lib/live-token/constants";
import { lookupPair, orientedPool } from "@/lib/live-token/discover";
import { loadPoolState, mintInfo } from "@/lib/live-token/pool";
import { ensureMainnet, withRpcRetry } from "@/lib/live-token/rpc";
import type { ResolvedLiveMarket } from "@/lib/live-token/types";
import {
  constantProductBuy,
  constantProductSell,
  feeBpsForDex,
  parseUiToAtoms,
  priceFromReserves,
} from "./math";
import type { SafeSizeQuoteMethod } from "./types";

export interface TradeFill {
  amountInAtoms: bigint;
  amountOutAtoms: bigint;
  priceBefore: string;
  priceAfter: string;
}

export interface PoolSimulator {
  quoteMethod: SafeSizeQuoteMethod;
  quoteMint: string;
  quoteDecimals: number;
  baseDecimals: number;
  quoteReserveAtoms: bigint;
  clone(): PoolSimulator;
  spotPrice(): string;
  buyQuote(amountInAtoms: bigint): TradeFill | null;
  sellBase(amountInAtoms: bigint): TradeFill | null;
}

class ConstantProductSimulator implements PoolSimulator {
  quoteMethod: SafeSizeQuoteMethod;
  quoteMint: string;
  quoteDecimals: number;
  baseDecimals: number;
  quoteReserveAtoms: bigint;
  private baseReserveAtoms: bigint;
  private feeBps: number;

  constructor(params: {
    quoteMethod: SafeSizeQuoteMethod;
    quoteMint: string;
    quoteDecimals: number;
    baseDecimals: number;
    baseReserveAtoms: bigint;
    quoteReserveAtoms: bigint;
    feeBps: number;
  }) {
    this.quoteMethod = params.quoteMethod;
    this.quoteMint = params.quoteMint;
    this.quoteDecimals = params.quoteDecimals;
    this.baseDecimals = params.baseDecimals;
    this.baseReserveAtoms = params.baseReserveAtoms;
    this.quoteReserveAtoms = params.quoteReserveAtoms;
    this.feeBps = params.feeBps;
  }

  clone(): PoolSimulator {
    return new ConstantProductSimulator({
      quoteMethod: this.quoteMethod,
      quoteMint: this.quoteMint,
      quoteDecimals: this.quoteDecimals,
      baseDecimals: this.baseDecimals,
      baseReserveAtoms: this.baseReserveAtoms,
      quoteReserveAtoms: this.quoteReserveAtoms,
      feeBps: this.feeBps,
    });
  }

  spotPrice(): string {
    return priceFromReserves(
      this.quoteReserveAtoms,
      this.baseReserveAtoms,
      this.quoteDecimals,
      this.baseDecimals,
    );
  }

  buyQuote(amountInAtoms: bigint): TradeFill | null {
    const priceBefore = this.spotPrice();
    const bought = constantProductBuy({
      baseReserveAtoms: this.baseReserveAtoms,
      quoteReserveAtoms: this.quoteReserveAtoms,
      amountInAtoms,
      feeBps: this.feeBps,
    });
    if (!bought) return null;
    this.baseReserveAtoms = bought.baseAfter;
    this.quoteReserveAtoms = bought.quoteAfter;
    return {
      amountInAtoms,
      amountOutAtoms: bought.amountOutAtoms,
      priceBefore,
      priceAfter: this.spotPrice(),
    };
  }

  sellBase(amountInAtoms: bigint): TradeFill | null {
    const priceBefore = this.spotPrice();
    const sold = constantProductSell({
      baseReserveAtoms: this.baseReserveAtoms,
      quoteReserveAtoms: this.quoteReserveAtoms,
      amountInAtoms,
      feeBps: this.feeBps,
    });
    if (!sold) return null;
    this.baseReserveAtoms = sold.baseAfter;
    this.quoteReserveAtoms = sold.quoteAfter;
    return {
      amountInAtoms,
      amountOutAtoms: sold.amountOutAtoms,
      priceBefore,
      priceAfter: this.spotPrice(),
    };
  }
}

class MeteoraSimulator implements PoolSimulator {
  quoteMethod: SafeSizeQuoteMethod;
  quoteMint: string;
  quoteDecimals: number;
  baseDecimals: number;
  quoteReserveAtoms: bigint;
  private session: SimSession;
  private actorSeq = 0;

  constructor(session: SimSession, quoteMethod: SafeSizeQuoteMethod) {
    this.session = session;
    this.quoteMethod = quoteMethod;
    this.quoteMint = session.quoteMint;
    this.quoteDecimals = session.quoteDecimals;
    this.baseDecimals = session.baseDecimals;
    this.quoteReserveAtoms = quoteReserveFromSession(session);
  }

  clone(): PoolSimulator {
    return new MeteoraSimulator(cloneSession(this.session), this.quoteMethod);
  }

  spotPrice(): string {
    return currentPrice(this.session);
  }

  buyQuote(amountInAtoms: bigint): TradeFill | null {
    return this.trade("buy", amountInAtoms);
  }

  sellBase(amountInAtoms: bigint): TradeFill | null {
    return this.trade("sell", amountInAtoms);
  }

  private trade(side: "buy" | "sell", amountInAtoms: bigint): TradeFill | null {
    if (amountInAtoms <= BigInt(0)) return null;
    const actor = `safe-size-${side}-${this.actorSeq}`;
    this.actorSeq += 1;
    try {
      const priceBefore = currentPrice(this.session);
      if (side === "sell") {
        this.session.holders.push({
          id: actor,
          kind: "custom",
          label: actor,
          tokenAmount: formatUiAmount(amountInAtoms, this.session.baseDecimals),
          supplyShareBps: 0,
          walletCount: 1,
          isPoolInventory: false,
        });
      }
      const fill =
        side === "buy"
          ? executeTrade(
              this.session,
              actor,
              "buy",
              formatUiAmount(amountInAtoms, this.session.quoteDecimals),
            )
          : executeTrade(
              this.session,
              actor,
              "sell",
              undefined,
              formatUiAmount(amountInAtoms, this.session.baseDecimals),
            );
      const amountOutAtoms = parseUiToAtoms(
        fill.amountOut,
        side === "buy" ? this.session.baseDecimals : this.session.quoteDecimals,
      );
      this.quoteReserveAtoms = quoteReserveFromSession(this.session);
      if (amountOutAtoms <= BigInt(0)) return null;
      return {
        amountInAtoms,
        amountOutAtoms,
        priceBefore,
        priceAfter: fill.priceAfter,
      };
    } catch {
      return null;
    }
  }
}

function quoteReserveFromSession(session: SimSession): bigint {
  if (session.venue === "constant-product") {
    return session.cpQuoteReserveAtoms ?? BigInt(0);
  }
  if (session.migrated && session.dammPool) {
    try {
      return dammQuoteReserve(session.dammPool, session.quoteDecimals);
    } catch {
      return BigInt(0);
    }
  }
  try {
    return BigInt(session.dbcPool.poolState.quoteReserve.toString());
  } catch {
    return BigInt(0);
  }
}

export function createConstantProductSimulator(params: {
  quoteMethod: SafeSizeQuoteMethod;
  quoteMint: string;
  quoteDecimals: number;
  baseDecimals: number;
  baseReserveAtoms: bigint;
  quoteReserveAtoms: bigint;
  feeBps: number;
}): PoolSimulator {
  return new ConstantProductSimulator(params);
}

function dummyBn(): BN {
  return new BN(0);
}

function dummyDbcConfig(): DbcQuoteConfig {
  const dummy = dummyBn();
  return {
    poolFees: {
      baseFee: {
        cliffFeeNumerator: dummy,
        firstFactor: 0,
        secondFactor: dummy,
        thirdFactor: dummy,
        baseFeeMode: 0,
      },
      dynamicFee: { initialized: 0, binStep: 0, variableFeeControl: 0 },
    },
    collectFeeMode: 0,
    sqrtStartPrice: dummy,
    migrationQuoteThreshold: dummy,
    migrationSqrtPrice: dummy,
    curve: [],
    enableFirstSwapWithMinFee: 0,
    quoteTokenFlag: 0,
    transferFeeFlag: 0,
    transferFeeBasisPoints: 0,
  };
}

function dummyDbcPool(): DbcVirtualPool {
  const dummy = dummyBn();
  return {
    poolState: {
      sqrtPrice: dummy,
      quoteReserve: dummy,
      activationPoint: dummy,
      hasSwap: 1,
      volatilityTracker: {
        volatilityAccumulator: dummy,
        volatilityReference: dummy,
        sqrtPriceReference: dummy,
        lastUpdateTimestamp: dummy,
      },
    },
  };
}

async function poolOwner(poolAddress: string): Promise<string | null> {
  try {
    const info = await withRpcRetry(async () => {
      const connection = await ensureMainnet();
      return connection.getAccountInfo(new PublicKey(poolAddress));
    });
    return info?.owner.toBase58() ?? null;
  } catch {
    return null;
  }
}

async function buildDirectMeteoraSimulator(params: {
  poolAddress: string;
  mint: string;
}): Promise<PoolSimulator | null> {
  const owner = await poolOwner(params.poolAddress);
  if (owner !== DBC_PROGRAM_ID && owner !== DAMM_V2_PROGRAM_ID) {
    return null;
  }
  const connection = await ensureMainnet();
  const slot = await connection.getSlot();
  const clockUnix = Math.floor(Date.now() / 1000);
  const base = await mintInfo(params.mint);

  if (owner === DBC_PROGRAM_ID) {
    const dbc = await getDbcClient();
    const pool = await dbc.state.getPool(params.poolAddress);
    if (!pool) return null;
    const state = pool.poolState;
    const configAddress = state.config.toBase58();
    const config = await dbc.state.getPoolConfig(state.config);
    if (!config) return null;
    const quoteMint = config.quoteMint.toBase58();
    const quoteDecimals = quoteMint === USDC_MINT ? 6 : 9;
    const session: SimSession = {
      mode: "live",
      dbcConfig: poolConfigFromLive(config),
      dbcPool: liveDbcPool(pool),
      migrated: state.isMigrated === 1,
      curveComplete: state.isMigrated === 1,
      baseDecimals: base.decimals,
      quoteDecimals,
      totalSupplyAtoms: base.supply,
      baseSoldAtoms: BigInt(0),
      poolAddress: params.poolAddress,
      configAddress,
      baseMint: params.mint,
      quoteMint,
      holders: [],
      soldByGroup: {},
      clockUnix,
      elapsedSeconds: 0,
      currentSlot: slot,
      activation: config.activationType === 0 ? "slot" : "timestamp",
      dammFeeBps: config.migratedPoolFeeBps || 100,
      approximateDynamicFee: false,
      compounding: config.migratedCollectFeeMode === 2,
      venue: "dbc",
      quoteMethod: "dbc",
    };
    if (session.migrated) {
      return null;
    }
    return new MeteoraSimulator(session, "dbc");
  }

  const damm = await getDammClient();
  const state = await damm.fetchPoolState(new PublicKey(params.poolAddress));
  const tokenA = state.tokenAMint.toBase58();
  const tokenB = state.tokenBMint.toBase58();
  const quoteMint = tokenA === params.mint ? tokenB : tokenA;
  const quoteDecimals = quoteMint === USDC_MINT ? 6 : 9;
  const session: SimSession = {
    mode: "live",
    dbcConfig: dummyDbcConfig(),
    dbcPool: dummyDbcPool(),
    dammPool: cloneDammPool(state),
    migrated: true,
    curveComplete: true,
    baseDecimals: base.decimals,
    quoteDecimals,
    totalSupplyAtoms: base.supply,
    baseSoldAtoms: BigInt(0),
    poolAddress: params.poolAddress,
    configAddress: params.poolAddress,
    baseMint: params.mint,
    quoteMint,
    dammV2PoolAddress: params.poolAddress,
    holders: [],
    soldByGroup: {},
    clockUnix,
    elapsedSeconds: 0,
    currentSlot: slot,
    activation: state.activationType === 0 ? "slot" : "timestamp",
    dammFeeBps: 100,
    approximateDynamicFee: state.poolFees?.dynamicFee?.initialized === 1,
    compounding: state.collectFeeMode === 2,
    venue: "damm-v2",
    quoteMethod: "damm-v2",
  };
  return new MeteoraSimulator(session, "damm-v2");
}

async function fillMissingReserves(params: {
  mint: string;
  poolAddress: string;
  baseReserveUi?: string;
  quoteReserveUi?: string;
}): Promise<{ baseReserveUi?: string; quoteReserveUi?: string }> {
  if (
    params.baseReserveUi &&
    params.quoteReserveUi &&
    params.baseReserveUi !== "0" &&
    params.quoteReserveUi !== "0"
  ) {
    return params;
  }
  try {
    const looked = await lookupPair(params.poolAddress);
    if (!looked) return params;
    const oriented = orientedPool(looked, params.mint);
    return {
      baseReserveUi:
        params.baseReserveUi && params.baseReserveUi !== "0"
          ? params.baseReserveUi
          : oriented.baseReserve,
      quoteReserveUi:
        params.quoteReserveUi && params.quoteReserveUi !== "0"
          ? params.quoteReserveUi
          : oriented.quoteReserve,
    };
  } catch {
    return params;
  }
}

export async function loadPoolSimulator(params: {
  market: ResolvedLiveMarket;
  poolAddress: string;
  dex: string;
  quoteMint: string;
  baseReserveUi?: string;
  quoteReserveUi?: string;
  decimals: number;
}): Promise<PoolSimulator | null> {
  const { market } = params;
  try {
    const exact = await buildDirectMeteoraSimulator({
      poolAddress: params.poolAddress,
      mint: market.mint,
    });
    if (exact) return exact;
  } catch {
    // Fall through to reserve math when the exact session cannot be built.
  }

  const filled = await fillMissingReserves({
    mint: market.mint,
    poolAddress: params.poolAddress,
    baseReserveUi: params.baseReserveUi,
    quoteReserveUi: params.quoteReserveUi,
  });
  let baseReserveUi = filled.baseReserveUi;
  let quoteReserveUi = filled.quoteReserveUi;
  let quoteMint = params.quoteMint || market.quoteMint || WRAPPED_SOL_MINT;
  let quoteDecimals = quoteMint === USDC_MINT ? 6 : 9;
  let decimals = params.decimals;
  const venue = market.activeVenue;

  if (
    !baseReserveUi ||
    !quoteReserveUi ||
    baseReserveUi === "0" ||
    quoteReserveUi === "0"
  ) {
    try {
      const loaded = await loadPoolState({
        ...market,
        activePoolAddress: params.poolAddress,
        dex: params.dex,
        quoteMint,
      });
      baseReserveUi = loaded.pool.baseReserve;
      quoteReserveUi = loaded.pool.quoteReserve;
      quoteMint = loaded.pool.quoteMint || quoteMint;
      quoteDecimals = loaded.quoteDecimals;
      decimals = loaded.decimals;
    } catch {
      return null;
    }
  }

  const baseReserveAtoms = parseUiToAtoms(baseReserveUi, decimals);
  const quoteReserveAtoms = parseUiToAtoms(quoteReserveUi, quoteDecimals);
  if (baseReserveAtoms <= BigInt(0) || quoteReserveAtoms <= BigInt(0)) {
    return null;
  }

  const probed = await pickQuoteMethod({
    venue,
    mint: market.mint,
    quoteMint,
    probeAtoms: BigInt(1_000_000),
    hasReserves: true,
  });
  const quoteMethod: SafeSizeQuoteMethod =
    probed === "aggregator" ? "aggregator" : "constant-product";

  return new ConstantProductSimulator({
    quoteMethod,
    quoteMint,
    quoteDecimals,
    baseDecimals: decimals,
    baseReserveAtoms,
    quoteReserveAtoms,
    feeBps:
      venue === "pumpfun-curve" ? 100 : feeBpsForDex(params.dex || market.dex),
  });
}
