import { BN } from "@coral-xyz/anchor";
import { type PoolState as DammPoolState } from "@meteora-ag/cp-amm-sdk";
import type {
  ChartPoint,
  Fill,
  HolderGroup,
  LaunchConfig,
  PoolState,
  PriceImpact,
  TradeSide,
} from "./contract";
import {
  atomsToBigInt,
  formatUiAmount,
  parseUiAmount,
  shareBps,
} from "./amounts";
import {
  applyDbcQuote,
  prepareDbcSwap,
  dbcCurveComplete,
  dbcFeeBps,
  dbcPrice,
  dbcProgressBps,
  formatQuoteReserve,
  initialDbcPool,
  launchToDbcConfig,
  quoteDbcSwap,
  type DbcQuoteConfig,
  type DbcVirtualPool,
} from "./dbc";
import {
  applyDammQuote,
  cloneDammPool,
  dammBaseReserve,
  dammPrice,
  dammQuoteReserve,
  openDammPool,
  quoteDammSwap,
} from "./damm";
import { DESIGN_CLOCK_START } from "./ids";

export interface SimSession {
  mode: "design" | "live";
  launch?: LaunchConfig;
  dbcConfig: DbcQuoteConfig;
  dbcPool: DbcVirtualPool;
  dammPool?: DammPoolState;
  migrated: boolean;
  curveComplete: boolean;
  baseDecimals: number;
  quoteDecimals: number;
  totalSupplyAtoms: bigint;
  baseSoldAtoms: bigint;
  poolAddress: string;
  configAddress: string;
  baseMint: string;
  quoteMint: string;
  dammV2PoolAddress?: string;
  holders: HolderGroup[];
  soldByGroup: Record<string, bigint>;
  clockUnix: number;
  elapsedSeconds: number;
  currentSlot: number;
  activation: "timestamp" | "slot";
  dammFeeBps: number;
  approximateDynamicFee: boolean;
  compounding: boolean;
  venue?: "dbc" | "damm-v2" | "constant-product";
  quoteMethod?: "dbc" | "damm-v2" | "aggregator" | "constant-product";
  cpBaseReserveAtoms?: bigint;
  cpQuoteReserveAtoms?: bigint;
  cpFeeBps?: number;
}

function bn(value: string | number | BN): BN {
  return BN.isBN(value) ? value : new BN(value.toString(10), 10);
}

export function cloneHolders(groups: HolderGroup[]): HolderGroup[] {
  return groups.map((group) => ({
    ...group,
    wallets: group.wallets?.map((wallet) => ({ ...wallet })),
  }));
}

export function defaultDesignHolders(launch: LaunchConfig): HolderGroup[] {
  const supply = parseUiAmount(launch.totalSupply, launch.baseDecimals);
  const migrationShare = Math.round(launch.percentageSupplyOnMigration * 100);
  const curveShare = Math.max(0, 10_000 - migrationShare);
  const curveAtoms = (supply * BigInt(curveShare)) / BigInt(10_000);
  const migrationAtoms = supply - curveAtoms;
  return [
    {
      id: "curve-vault",
      kind: "curve-vault",
      label: "Curve vault",
      tokenAmount: formatUiAmount(curveAtoms, launch.baseDecimals),
      supplyShareBps: curveShare,
      walletCount: 1,
      isPoolInventory: true,
    },
    {
      id: "dev-bag",
      kind: "dev-bag",
      label: "Dev bag",
      tokenAmount: "0",
      supplyShareBps: 0,
      walletCount: 1,
      isPoolInventory: false,
    },
    {
      id: "migration-reserve",
      kind: "custom",
      label: "Migration reserve",
      tokenAmount: formatUiAmount(migrationAtoms, launch.baseDecimals),
      supplyShareBps: migrationShare,
      walletCount: 1,
      isPoolInventory: true,
    },
  ];
}

export function refreshHolderShares(session: SimSession): void {
  for (const group of session.holders) {
    const atoms = parseUiAmount(group.tokenAmount, session.baseDecimals);
    group.supplyShareBps = shareBps(atoms, session.totalSupplyAtoms);
  }
}

function findGroup(session: SimSession, id: string): HolderGroup | undefined {
  return session.holders.find((group) => group.id === id);
}

function addTokens(session: SimSession, groupId: string, delta: bigint): void {
  let group = findGroup(session, groupId);
  if (!group) {
    group = {
      id: groupId,
      kind: "custom",
      label: groupId,
      tokenAmount: "0",
      supplyShareBps: 0,
      walletCount: 1,
      isPoolInventory: false,
    };
    session.holders.push(group);
  }
  const next = parseUiAmount(group.tokenAmount, session.baseDecimals) + delta;
  if (next < BigInt(0)) {
    throw new Error("insufficient-balance");
  }
  group.tokenAmount = formatUiAmount(next, session.baseDecimals);
}

export function createDesignSession(
  launch: LaunchConfig,
  holders: HolderGroup[],
  clockStartUnix?: number,
): SimSession {
  const dbcConfig = launchToDbcConfig(launch);
  return {
    mode: "design",
    launch,
    dbcConfig,
    dbcPool: (() => {
      const pool = initialDbcPool(dbcConfig);
      // On-chain baseReserve starts at pre-migration supply, not curve inventory.
      pool.poolState.baseReserve = new BN(
        parseUiAmount(launch.totalSupply, launch.baseDecimals).toString(10),
        10,
      );
      return pool;
    })(),
    migrated: false,
    curveComplete: false,
    baseDecimals: launch.baseDecimals,
    quoteDecimals: launch.quoteDecimals,
    totalSupplyAtoms: parseUiAmount(launch.totalSupply, launch.baseDecimals),
    baseSoldAtoms: BigInt(0),
    poolAddress: "SimDesignPool1111111111111111111111111111",
    configAddress: "SimDesignConfig11111111111111111111111111",
    baseMint: "SimDesignMint1111111111111111111111111111",
    quoteMint: launch.quoteMint,
    holders: holders.length > 0 ? cloneHolders(holders) : defaultDesignHolders(launch),
    soldByGroup: {},
    clockUnix: clockStartUnix ?? DESIGN_CLOCK_START,
    elapsedSeconds: 0,
    currentSlot: 0,
    activation: launch.activation,
    dammFeeBps: launch.dammFeeBps,
    approximateDynamicFee: false,
    compounding:
      launch.id === "bags-default" ||
      (launch.dammFeeBps === 200 && launch.creatorTradingFeePercentage === 0),
  };
}

export function cloneSession(session: SimSession): SimSession {
  return {
    ...session,
    dbcConfig: {
      ...session.dbcConfig,
      sqrtStartPrice: bn(session.dbcConfig.sqrtStartPrice),
      migrationQuoteThreshold: bn(session.dbcConfig.migrationQuoteThreshold),
      migrationSqrtPrice: bn(session.dbcConfig.migrationSqrtPrice),
      curve: session.dbcConfig.curve.map((point) => ({
        sqrtPrice: bn(point.sqrtPrice),
        liquidity: bn(point.liquidity),
      })),
      poolFees: {
        baseFee: { ...session.dbcConfig.poolFees.baseFee },
        dynamicFee: { ...session.dbcConfig.poolFees.dynamicFee },
      },
    },
    dbcPool: {
      poolState: {
        ...session.dbcPool.poolState,
        sqrtPrice: bn(session.dbcPool.poolState.sqrtPrice),
        quoteReserve: bn(session.dbcPool.poolState.quoteReserve),
        activationPoint: bn(session.dbcPool.poolState.activationPoint),
        volatilityTracker: {
          volatilityAccumulator: bn(
            session.dbcPool.poolState.volatilityTracker.volatilityAccumulator,
          ),
          volatilityReference: bn(
            session.dbcPool.poolState.volatilityTracker.volatilityReference ?? 0,
          ),
          sqrtPriceReference: bn(
            session.dbcPool.poolState.volatilityTracker.sqrtPriceReference ?? 0,
          ),
          lastUpdateTimestamp: bn(
            session.dbcPool.poolState.volatilityTracker.lastUpdateTimestamp ?? 0,
          ),
        },
        baseReserve: session.dbcPool.poolState.baseReserve
          ? bn(session.dbcPool.poolState.baseReserve)
          : undefined,
      },
    },
    dammPool: session.dammPool ? cloneDammPool(session.dammPool) : undefined,
    holders: cloneHolders(session.holders),
    soldByGroup: { ...session.soldByGroup },
    cpBaseReserveAtoms: session.cpBaseReserveAtoms,
    cpQuoteReserveAtoms: session.cpQuoteReserveAtoms,
  };
}

export function currentPrice(session: SimSession): string {
  if (session.venue === "constant-product") {
    const base = session.cpBaseReserveAtoms ?? BigInt(0);
    const quote = session.cpQuoteReserveAtoms ?? BigInt(0);
    if (base <= BigInt(0) || quote <= BigInt(0)) {
      return "0";
    }
    const baseUi = Number(base) / 10 ** session.baseDecimals;
    const quoteUi = Number(quote) / 10 ** session.quoteDecimals;
    if (!(baseUi > 0)) return "0";
    return (quoteUi / baseUi).toFixed(18).replace(/\.?0+$/, "");
  }
  if (session.migrated && session.dammPool) {
    return dammPrice(
      session.dammPool.sqrtPrice,
      session.baseDecimals,
      session.quoteDecimals,
    );
  }
  return dbcPrice(
    session.dbcPool.poolState.sqrtPrice,
    session.baseDecimals,
    session.quoteDecimals,
  );
}

export function currentMarketCap(session: SimSession): string {
  const price = Number(currentPrice(session));
  const supply = Number(
    formatUiAmount(session.totalSupplyAtoms, session.baseDecimals),
  );
  return formatUiAmount(
    parseUiAmount((price * supply).toFixed(session.quoteDecimals), session.quoteDecimals),
    session.quoteDecimals,
  );
}

export function chartPoint(session: SimSession): ChartPoint {
  const quoteReserve = session.venue === "constant-product"
    ? formatUiAmount(session.cpQuoteReserveAtoms ?? BigInt(0), session.quoteDecimals)
    : session.migrated && session.dammPool
    ? formatUiAmount(dammQuoteReserve(session.dammPool, session.quoteDecimals), session.quoteDecimals)
    : formatQuoteReserve(session.dbcPool, session.quoteDecimals);
  return {
    t: session.clockUnix,
    price: currentPrice(session),
    marketCapQuote: currentMarketCap(session),
    quoteReserve,
    baseSold: formatUiAmount(session.baseSoldAtoms, session.baseDecimals),
    source: "simulated",
  };
}

export function toPoolState(session: SimSession): PoolState {
  const migrated = session.migrated;
  if (session.venue === "constant-product") {
    return {
      poolAddress: session.poolAddress,
      configAddress: null as unknown as string,
      baseMint: session.baseMint,
      quoteMint: session.quoteMint,
      sqrtPrice: null as unknown as string,
      price: currentPrice(session),
      quoteReserve: formatUiAmount(
        session.cpQuoteReserveAtoms ?? BigInt(0),
        session.quoteDecimals,
      ),
      baseReserve: formatUiAmount(
        session.cpBaseReserveAtoms ?? BigInt(0),
        session.baseDecimals,
      ),
      migrationQuoteThreshold: null as unknown as string,
      curveProgressBps: null as unknown as number,
      migrated: false,
    };
  }
  const sqrt = migrated && session.dammPool
    ? session.dammPool.sqrtPrice.toString(10)
    : session.dbcPool.poolState.sqrtPrice.toString(10);
  const quoteReserve = migrated && session.dammPool
    ? formatUiAmount(dammQuoteReserve(session.dammPool, session.quoteDecimals), session.quoteDecimals)
    : formatQuoteReserve(session.dbcPool, session.quoteDecimals);
  const baseReserve = migrated && session.dammPool
    ? formatUiAmount(dammBaseReserve(session.dammPool), session.baseDecimals)
    : formatUiAmount(
        session.totalSupplyAtoms - session.baseSoldAtoms,
        session.baseDecimals,
      );
  return {
    poolAddress: session.poolAddress,
    configAddress: session.configAddress,
    baseMint: session.baseMint,
    quoteMint: session.quoteMint,
    sqrtPrice: sqrt,
    price: currentPrice(session),
    quoteReserve,
    baseReserve,
    migrationQuoteThreshold: formatUiAmount(
      atomsToBigInt(session.dbcConfig.migrationQuoteThreshold),
      session.quoteDecimals,
    ),
    curveProgressBps: migrated || session.curveComplete
      ? 10_000
      : dbcProgressBps(session.dbcPool, session.dbcConfig),
    migrated,
    dammV2PoolAddress: session.dammV2PoolAddress,
  };
}

function migrateIfNeeded(session: SimSession): void {
  if (session.migrated) return;
  if (!dbcCurveComplete(session.dbcPool, session.dbcConfig)) return;
  session.curveComplete = true;
  session.dammPool = openDammPool({
    migrationQuoteThreshold: session.dbcConfig.migrationQuoteThreshold.toString(10),
    dammFeeBps: session.dammFeeBps,
    migrationSqrtPrice: session.dbcConfig.migrationSqrtPrice,
    baseMint: session.baseMint.startsWith("Sim")
      ? "11111111111111111111111111111112"
      : session.baseMint,
    quoteMint: session.quoteMint,
    compounding: session.compounding,
  });
  session.migrated = true;
  session.dammV2PoolAddress =
    session.mode === "design"
      ? "SimDammV2Pool111111111111111111111111111"
      : session.dammV2PoolAddress ?? "SimDammV2Pool111111111111111111111111111";
}

export function currentPoint(session: SimSession): BN {
  if (session.activation === "slot") {
    return new BN(session.currentSlot, 10);
  }
  if (session.mode === "live") {
    return new BN(session.clockUnix, 10);
  }
  return new BN(session.elapsedSeconds, 10);
}

export function executeTrade(
  session: SimSession,
  actorGroupId: string,
  side: TradeSide,
  amountQuote?: string,
  amountBase?: string,
  supplyShareBps?: number,
): Fill {
  let actor = findGroup(session, actorGroupId);
  if (!actor) {
    if (side === "sell") {
      throw new Error("insufficient-balance");
    }
    actor = {
      id: actorGroupId,
      kind: "custom",
      label: actorGroupId,
      tokenAmount: "0",
      supplyShareBps: 0,
      walletCount: 1,
      isPoolInventory: false,
    };
    session.holders.push(actor);
  }
  let amountIn: bigint;
  if (side === "buy") {
    if (!amountQuote) throw new Error("amountQuote is required");
    amountIn = parseUiAmount(amountQuote, session.quoteDecimals);
  } else if (amountBase) {
    amountIn = parseUiAmount(amountBase, session.baseDecimals);
  } else if (supplyShareBps !== undefined) {
    const bag = parseUiAmount(actor.tokenAmount, session.baseDecimals);
    amountIn = (bag * BigInt(supplyShareBps)) / BigInt(10_000);
  } else {
    throw new Error("sell amount is required");
  }
  if (amountIn <= BigInt(0)) {
    throw new Error("amount must be greater than zero");
  }
  if (side === "sell") {
    const bag = parseUiAmount(actor.tokenAmount, session.baseDecimals);
    if (amountIn > bag) {
      amountIn = bag;
    }
    if (amountIn <= BigInt(0)) {
      throw new Error("insufficient-balance");
    }
  }

  const priceBefore = currentPrice(session);
  let fillQuote;
  let continuedOnDamm = false;
  let unfilled = BigInt(0);
  if (session.venue === "constant-product") {
    const feeBps = session.cpFeeBps ?? 25;
    const base = session.cpBaseReserveAtoms ?? BigInt(0);
    const quote = session.cpQuoteReserveAtoms ?? BigInt(0);
    if (base <= BigInt(0) || quote <= BigInt(0)) {
      throw Object.assign(
        new Error(
          "Aggregator quote failed and constant-product fallback could not be computed.",
        ),
        { code: "quote-failure" },
      );
    }
    const feeGross = (amountIn * BigInt(feeBps)) / BigInt(10_000);
    const inAfterFee = amountIn - feeGross;
    const amountOut =
      side === "sell"
        ? (quote * inAfterFee) / (base + inAfterFee)
        : (base * inAfterFee) / (quote + inAfterFee);
    if (amountOut < BigInt(0)) {
      throw Object.assign(
        new Error(
          "Aggregator quote failed and constant-product fallback could not be computed.",
        ),
        { code: "quote-failure" },
      );
    }
    if (side === "sell") {
      session.cpBaseReserveAtoms = base + inAfterFee;
      session.cpQuoteReserveAtoms = quote - amountOut;
    } else {
      session.cpQuoteReserveAtoms = quote + inAfterFee;
      session.cpBaseReserveAtoms = base - amountOut;
    }
    const priceAfter = currentPrice(session);
    fillQuote = {
      amountIn,
      amountOut,
      feeGross,
      feeBps,
      impactBps:
        Number(priceBefore) > 0
          ? Math.round((Number(priceAfter) / Number(priceBefore) - 1) * 10_000)
          : 0,
      quoteDelta: side === "sell" ? amountOut : amountIn,
      baseDelta: side === "sell" ? amountIn : amountOut,
    };
  } else if (side === "buy") {
    const bought = spendBuy(session, amountIn);
    fillQuote = bought.quote;
    continuedOnDamm = bought.continuedOnDamm;
    unfilled = bought.unfilled;
    amountIn = bought.spent;
  } else if (session.migrated && session.dammPool) {
    fillQuote = quoteDammSwap({
      pool: session.dammPool,
      side,
      amountIn,
      currentPoint: currentPoint(session),
      baseDecimals: session.baseDecimals,
      quoteDecimals: session.quoteDecimals,
    });
    applyDammQuote(session.dammPool, fillQuote.raw, side);
  } else {
    if (dbcCurveComplete(session.dbcPool, session.dbcConfig)) {
      migrateIfNeeded(session);
      return executeTrade(
        session,
        actorGroupId,
        side,
        amountQuote,
        amountBase,
        supplyShareBps,
      );
    }
    prepareDbcSwap(
      session.dbcPool,
      session.dbcConfig,
      new BN(session.clockUnix, 10),
    );
    fillQuote = quoteDbcSwap({
      pool: session.dbcPool,
      config: session.dbcConfig,
      side,
      amountIn,
      currentPoint: currentPoint(session),
      baseDecimals: session.baseDecimals,
      quoteDecimals: session.quoteDecimals,
      partialFill: false,
    });
    applyDbcQuote(
      session.dbcPool,
      session.dbcConfig,
      fillQuote,
      new BN(session.clockUnix, 10),
    );
    migrateIfNeeded(session);
  }

  const vaultId =
    session.holders.find((group) => group.kind === "curve-vault")?.id ??
    "curve-vault";
  if (side === "buy") {
    addTokens(session, actorGroupId, fillQuote.amountOut);
    try {
      addTokens(session, vaultId, -fillQuote.amountOut);
    } catch {
      // Live snapshots can omit a vault row; the pool quote still stands.
    }
    session.baseSoldAtoms += fillQuote.amountOut;
  } else {
    addTokens(session, actorGroupId, -fillQuote.amountIn);
    try {
      addTokens(session, vaultId, fillQuote.amountIn);
    } catch {
      // Live snapshots can omit a vault row; the pool quote still stands.
    }
    session.baseSoldAtoms =
      session.baseSoldAtoms > fillQuote.amountIn
        ? session.baseSoldAtoms - fillQuote.amountIn
        : BigInt(0);
    session.soldByGroup[actorGroupId] =
      (session.soldByGroup[actorGroupId] ?? BigInt(0)) + fillQuote.amountIn;
  }
  refreshHolderShares(session);

  const feeDecimals =
    side === "buy" && session.launch?.collectFeeMode === "output"
      ? session.baseDecimals
      : session.quoteDecimals;
  const feeQuote =
    feeDecimals === session.quoteDecimals
      ? formatUiAmount(fillQuote.feeGross, session.quoteDecimals)
      : formatUiAmount(
          fillQuote.feeGross,
          session.baseDecimals,
        );
  const impact: PriceImpact = {
    priceBefore,
    priceAfter: currentPrice(session),
    impactBps:
      side === "buy"
        ? Math.round(
            (Number(currentPrice(session)) / Number(priceBefore) - 1) * 10_000,
          )
        : fillQuote.impactBps,
    quoteDelta: formatUiAmount(
      fillQuote.quoteDelta < BigInt(0) ? -fillQuote.quoteDelta : fillQuote.quoteDelta,
      session.quoteDecimals,
    ),
    baseDelta: formatUiAmount(
      fillQuote.baseDelta < BigInt(0) ? -fillQuote.baseDelta : fillQuote.baseDelta,
      session.baseDecimals,
    ),
  };
  if (fillQuote.quoteDelta < BigInt(0)) {
    impact.quoteDelta = `-${impact.quoteDelta}`;
  }
  if (fillQuote.baseDelta < BigInt(0)) {
    impact.baseDelta = `-${impact.baseDelta}`;
  }

  const fill: Fill = {
    stepId: "",
    actorGroupId,
    side,
    amountIn: formatUiAmount(
      fillQuote.amountIn,
      side === "buy" ? session.quoteDecimals : session.baseDecimals,
    ),
    amountOut: formatUiAmount(
      fillQuote.amountOut,
      side === "buy" ? session.baseDecimals : session.quoteDecimals,
    ),
    feeQuote,
    feeBps:
      session.venue === "constant-product" || session.migrated
        ? fillQuote.feeBps
        : dbcFeeBps(session.dbcConfig, session.dbcPool, currentPoint(session)),
    priceBefore,
    priceAfter: currentPrice(session),
    priceImpact: impact,
    quoteKind:
      session.quoteMethod ??
      (session.venue === "constant-product" ? "constant-product" : "dbc"),
  };
  if (continuedOnDamm && unfilled === BigInt(0)) {
    fill.note =
      "The buy filled the rest of the bonding curve and continued on DAMM v2.";
  } else if (unfilled > BigInt(0)) {
    fill.note = `The buy filled the bonding curve and spent ${fill.amountIn}; ${formatUiAmount(unfilled, session.quoteDecimals)} quote was left unfilled.`;
  }
  return fill;
}

function spendBuy(
  session: SimSession,
  requested: bigint,
): {
  quote: {
    amountIn: bigint;
    amountOut: bigint;
    feeGross: bigint;
    feeBps: number;
    impactBps: number;
    quoteDelta: bigint;
    baseDelta: bigint;
  };
  spent: bigint;
  unfilled: bigint;
  continuedOnDamm: boolean;
} {
  let remaining = requested;
  let spent = BigInt(0);
  let received = BigInt(0);
  let feeGross = BigInt(0);
  let feeBps = 0;
  let quoteDelta = BigInt(0);
  let baseDelta = BigInt(0);
  let continuedOnDamm = false;
  let guard = 0;
  while (remaining > BigInt(0) && guard < 4) {
    guard += 1;
    if (!session.migrated && dbcCurveComplete(session.dbcPool, session.dbcConfig)) {
      migrateIfNeeded(session);
    }
    if (session.migrated && session.dammPool) {
      if (spent > BigInt(0)) continuedOnDamm = true;
      const damm = quoteDammSwap({
        pool: session.dammPool,
        side: "buy",
        amountIn: remaining,
        currentPoint: currentPoint(session),
        baseDecimals: session.baseDecimals,
        quoteDecimals: session.quoteDecimals,
      });
      applyDammQuote(session.dammPool, damm.raw, "buy");
      spent += damm.amountIn;
      received += damm.amountOut;
      feeGross += damm.feeGross;
      feeBps = damm.feeBps;
      quoteDelta += damm.quoteDelta;
      baseDelta += damm.baseDelta;
      remaining = damm.amountLeft;
      continue;
    }
    prepareDbcSwap(
      session.dbcPool,
      session.dbcConfig,
      new BN(session.clockUnix, 10),
    );
    const curve = quoteDbcSwap({
      pool: session.dbcPool,
      config: session.dbcConfig,
      side: "buy",
      amountIn: remaining,
      currentPoint: currentPoint(session),
      baseDecimals: session.baseDecimals,
      quoteDecimals: session.quoteDecimals,
      partialFill: true,
    });
    applyDbcQuote(
      session.dbcPool,
      session.dbcConfig,
      curve,
      new BN(session.clockUnix, 10),
    );
    migrateIfNeeded(session);
    spent += curve.amountIn;
    received += curve.amountOut;
    feeGross += curve.feeGross;
    feeBps = curve.feeBps;
    quoteDelta += curve.quoteDelta;
    baseDelta += curve.baseDelta;
    if (curve.amountIn <= BigInt(0)) break;
    remaining = curve.amountLeft;
  }
  const priceBefore = currentPrice(session);
  void priceBefore;
  return {
    quote: {
      amountIn: spent,
      amountOut: received,
      feeGross,
      feeBps,
      impactBps: 0,
      quoteDelta,
      baseDelta,
    },
    spent,
    unfilled: remaining,
    continuedOnDamm,
  };
}

export function executeOffChart(
  session: SimSession,
  sellerGroupId: string,
  buyerGroupId: string,
  tokenAmount: string,
  quoteAmount: string,
): Fill {
  const seller = findGroup(session, sellerGroupId);
  if (!seller) throw new Error(`unknown seller group ${sellerGroupId}`);
  const atoms = parseUiAmount(tokenAmount, session.baseDecimals);
  const bag = parseUiAmount(seller.tokenAmount, session.baseDecimals);
  if (atoms > bag) throw new Error("insufficient-balance");
  addTokens(session, sellerGroupId, -atoms);
  addTokens(session, buyerGroupId, atoms);
  refreshHolderShares(session);
  const price = currentPrice(session);
  return {
    stepId: "",
    actorGroupId: sellerGroupId,
    side: "off-chart",
    amountIn: formatUiAmount(atoms, session.baseDecimals),
    amountOut: quoteAmount,
    feeQuote: "0",
    feeBps: 0,
    priceBefore: price,
    priceAfter: price,
    priceImpact: {
      priceBefore: price,
      priceAfter: price,
      impactBps: 0,
      quoteDelta: "0",
      baseDelta: "0",
    },
    quoteKind: "dbc",
  };
}

export function advanceClock(session: SimSession, seconds: number): void {
  session.clockUnix += seconds;
  session.elapsedSeconds += seconds;
}

function applyPoolBuy(session: SimSession, amountIn: bigint): bigint {
  if (amountIn <= BigInt(0)) return BigInt(0);
  const bought = spendBuy(session, amountIn);
  session.baseSoldAtoms += bought.quote.amountOut;
  return bought.quote.amountOut;
}

/**
 * Design requests carry holder bags but not pool reserves. Replay buys until
 * non-inventory holdings match, so later sells quote against that curve state.
 */
export function seedDesignCurveFromHolders(session: SimSession): void {
  if (session.mode !== "design" || session.baseSoldAtoms > BigInt(0)) return;
  const held = session.holders
    .filter((group) => !group.isPoolInventory)
    .reduce(
      (sum, group) => sum + parseUiAmount(group.tokenAmount, session.baseDecimals),
      BigInt(0),
    );
  if (held <= BigInt(0)) return;

  const vault = session.holders.find((group) => group.kind === "curve-vault");
  if (vault) {
    const startVault = parseUiAmount(
      defaultDesignHolders(session.launch!).find((group) => group.kind === "curve-vault")!
        .tokenAmount,
      session.baseDecimals,
    );
    const currentVault = parseUiAmount(vault.tokenAmount, session.baseDecimals);
    if (currentVault >= startVault && held > BigInt(0)) {
      vault.tokenAmount = formatUiAmount(
        startVault > held ? startVault - held : BigInt(0),
        session.baseDecimals,
      );
    }
  }

  let lo = BigInt(1);
  let hi = atomsToBigInt(session.dbcConfig.migrationQuoteThreshold) * BigInt(4);
  if (hi < BigInt(1_000_000)) hi = BigInt(1_000_000);
  while (lo < hi) {
    const mid = (lo + hi) / BigInt(2);
    const probe = cloneSession(session);
    const out = applyPoolBuy(probe, mid);
    if (out >= held) hi = mid;
    else lo = mid + BigInt(1);
  }
  applyPoolBuy(session, lo);
  refreshHolderShares(session);
}
