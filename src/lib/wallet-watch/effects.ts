import {
  DEFAULT_ABSORB_HOLD_SECONDS,
  DEFAULT_ABSORB_NEW_LOW_BPS,
  DEFAULT_ABSORB_RECOVERY_FRACTION,
  DEFAULT_ABSORB_SIZE_OF_LOOKBACK_SELLS,
  DEFAULT_ABSORB_THIN_SUPPLY_BPS,
  DEFAULT_CASCADE_ACCEL_MIN_SELLS,
  DEFAULT_CASCADE_DROP_FROM_POST_BPS,
  DEFAULT_CASCADE_DROP_FROM_PRE_BPS,
  DEFAULT_CASCADE_FOLLOW_FLOOR_SOL,
  DEFAULT_CASCADE_IMPACT_BPS,
  DEFAULT_CASCADE_MAX_WALLET_SHARE,
  DEFAULT_CASCADE_MIN_WALLETS,
  DEFAULT_CASCADE_SIZE_SOL,
  DEFAULT_CASCADE_SUPPLY_BPS,
  DEFAULT_CASCADE_WINDOW_SECONDS,
  DEFAULT_DIP_NEAR_EXTREME_RETURN_BPS,
  DEFAULT_DIP_RETURN_BPS,
  DEFAULT_DUST_SOL,
  DEFAULT_DUST_USD,
  DEFAULT_FOLLOW_ON_BASELINE_MULTIPLE,
  DEFAULT_FOLLOW_ON_FAST_SECONDS,
  DEFAULT_FOLLOW_ON_FLOOR_SOL,
  DEFAULT_FOLLOW_ON_MID_SECONDS,
  DEFAULT_FOLLOW_ON_MIN_WALLETS,
  DEFAULT_FOLLOW_ON_SELL_FAST_SECONDS,
  DEFAULT_FOLLOW_ON_SIZE_MULTIPLE,
  DEFAULT_FOLLOW_ON_WINDOW_SECONDS,
  DEFAULT_LOOKBACK_SECONDS,
  DEFAULT_LOOKBACK_THIN_TRADES,
  DEFAULT_LOOKBACK_TRADE_FALLBACK,
  DEFAULT_NEAR_EXTREME_BPS,
  DEFAULT_STRENGTH_NEAR_EXTREME_RETURN_BPS,
  DEFAULT_STRENGTH_RETURN_BPS,
  DEFAULT_THIN_BASELINE_TRADES,
  TRADE_EFFECT_RESEARCH_FILE,
} from "@/lib/market-tape/constants";
import { asDecimal, asNumber, moveBps } from "@/lib/market-tape/numbers";
import { compareTapeOrder, orderKnown } from "@/lib/market-tape/parse";
import type {
  FollowOnWindow,
  TapeTrade,
  TradeEffectDefaults,
  TradeEffectLabel,
  TradeEffects,
} from "@/lib/market-tape/types";

export function documentedEffectDefaults(
  overrides?: Partial<Pick<TradeEffectDefaults, "followOnWindowSeconds">>,
): TradeEffectDefaults {
  return {
    lookbackSeconds: DEFAULT_LOOKBACK_SECONDS,
    lookbackTradeFallback: DEFAULT_LOOKBACK_TRADE_FALLBACK,
    followOnWindowSeconds:
      overrides?.followOnWindowSeconds ?? DEFAULT_FOLLOW_ON_WINDOW_SECONDS,
    followOnFastSeconds: DEFAULT_FOLLOW_ON_FAST_SECONDS,
    followOnMidSeconds: DEFAULT_FOLLOW_ON_MID_SECONDS,
    followOnSellFastSeconds: DEFAULT_FOLLOW_ON_SELL_FAST_SECONDS,
    absorbHoldSeconds: DEFAULT_ABSORB_HOLD_SECONDS,
    cascadeWindowSeconds: DEFAULT_CASCADE_WINDOW_SECONDS,
    dustUsd: DEFAULT_DUST_USD,
    dustSol: DEFAULT_DUST_SOL,
    followOnFloorSol: DEFAULT_FOLLOW_ON_FLOOR_SOL,
    source: "research-v5",
    researchFile: TRADE_EFFECT_RESEARCH_FILE,
  };
}

function isDust(trade: TapeTrade, defaults: TradeEffectDefaults): boolean {
  if (trade.volumeUsd !== undefined && asNumber(trade.volumeUsd) > 0) {
    return asNumber(trade.volumeUsd) < defaults.dustUsd;
  }
  return asNumber(trade.quoteAmount) < defaults.dustSol;
}

function isAfter(trade: TapeTrade, watched: TapeTrade): boolean | null {
  if (!orderKnown(trade, watched)) {
    return null;
  }
  return compareTapeOrder(trade, watched) > 0;
}

function inPostWindow(
  trade: TapeTrade,
  watched: TapeTrade,
  windowSeconds: number,
): boolean | null {
  const after = isAfter(trade, watched);
  if (after === null) {
    return trade.timestampUnix === watched.timestampUnix ? null : false;
  }
  if (!after) {
    return false;
  }
  return trade.timestampUnix <= watched.timestampUnix + windowSeconds;
}

function inBaseline(
  trade: TapeTrade,
  watched: TapeTrade,
  windowSeconds: number,
): boolean {
  const after = isAfter(trade, watched);
  if (after !== false) {
    return false;
  }
  return trade.timestampUnix >= watched.timestampUnix - windowSeconds;
}

function measureWindow(
  tape: TapeTrade[],
  watched: TapeTrade,
  windowSeconds: number,
  defaults: TradeEffectDefaults,
  nowUnix: number,
): FollowOnWindow {
  let buyQuote = 0;
  let sellQuote = 0;
  let buyCount = 0;
  let sellCount = 0;
  const buyWallets = new Set<string>();
  const sellWallets = new Set<string>();
  let sameSecondOrderUnknown = false;

  for (const row of tape) {
    if (row.id === watched.id || row.wallet === watched.wallet) {
      continue;
    }
    const inWindow = inPostWindow(row, watched, windowSeconds);
    if (inWindow === null) {
      sameSecondOrderUnknown = true;
      continue;
    }
    if (!inWindow || isDust(row, defaults)) {
      continue;
    }
    if (row.side === "buy") {
      buyQuote += asNumber(row.quoteAmount);
      buyCount += 1;
      buyWallets.add(row.wallet);
    } else {
      sellQuote += asNumber(row.quoteAmount);
      sellCount += 1;
      sellWallets.add(row.wallet);
    }
  }

  return {
    windowSeconds,
    complete: nowUnix >= watched.timestampUnix + windowSeconds,
    buyQuote: asDecimal(buyQuote),
    sellQuote: asDecimal(sellQuote),
    buyCount,
    sellCount,
    buyWallets: buyWallets.size,
    sellWallets: sellWallets.size,
    sameSecondOrderUnknown,
  };
}

function baselineStats(
  tape: TapeTrade[],
  watched: TapeTrade,
  windowSeconds: number,
  defaults: TradeEffectDefaults,
): { buyQuote: number; sellQuote: number; trades: number } {
  let buyQuote = 0;
  let sellQuote = 0;
  let trades = 0;
  for (const row of tape) {
    if (row.id === watched.id || row.wallet === watched.wallet) {
      continue;
    }
    if (!inBaseline(row, watched, windowSeconds) || isDust(row, defaults)) {
      continue;
    }
    trades += 1;
    if (row.side === "buy") {
      buyQuote += asNumber(row.quoteAmount);
    } else {
      sellQuote += asNumber(row.quoteAmount);
    }
  }
  return { buyQuote, sellQuote, trades };
}

function tradesBefore(tape: TapeTrade[], watched: TapeTrade): TapeTrade[] {
  return tape.filter((row) => {
    if (row.id === watched.id) return false;
    const after = isAfter(row, watched);
    if (after === null) {
      return row.timestampUnix < watched.timestampUnix;
    }
    return after === false;
  });
}

function lookbackSet(
  tape: TapeTrade[],
  watched: TapeTrade,
  defaults: TradeEffectDefaults,
): { trades: TapeTrade[]; usedFallback: boolean } {
  const before = tradesBefore(tape, watched);
  const clock = before.filter(
    (row) => row.timestampUnix >= watched.timestampUnix - defaults.lookbackSeconds,
  );
  if (clock.length >= DEFAULT_LOOKBACK_THIN_TRADES) {
    return { trades: clock, usedFallback: false };
  }
  return {
    trades: before.slice(-defaults.lookbackTradeFallback),
    usedFallback: before.length > 0,
  };
}

function followFloor(
  baselineQuote: number,
  tradeQuote: number,
  thin: boolean,
  defaults: TradeEffectDefaults,
): number {
  const sizeTerm = DEFAULT_FOLLOW_ON_SIZE_MULTIPLE * tradeQuote;
  if (thin) {
    return Math.max(sizeTerm, defaults.followOnFloorSol);
  }
  return Math.max(
    DEFAULT_FOLLOW_ON_BASELINE_MULTIPLE * baselineQuote,
    sizeTerm,
    defaults.followOnFloorSol,
  );
}

function pickPrimary(labels: TradeEffectLabel[]): TradeEffectLabel | null {
  const order: TradeEffectLabel[] = [
    "triggered-cascade",
    "absorbed-dip",
    "sold-into-dip",
    "sold-into-strength",
    "follow-on-sell-volume",
    "follow-on-buy-volume",
  ];
  if (
    labels.includes("sold-into-dip") &&
    labels.includes("sold-into-strength")
  ) {
    return (
      order.find(
        (label) =>
          labels.includes(label) &&
          label !== "sold-into-dip" &&
          label !== "sold-into-strength",
      ) ?? null
    );
  }
  return order.find((label) => labels.includes(label)) ?? null;
}

export function measureTradeEffects(
  trade: TapeTrade,
  tape: TapeTrade[],
  defaults: TradeEffectDefaults,
  supply: string,
  nowUnix = Math.floor(Date.now() / 1000),
): TradeEffects {
  const before = tradesBefore(tape, trade);
  const previous = before.at(-1);
  const priceAfter = asNumber(trade.priceQuote);
  const priceBefore = previous ? asNumber(previous.priceQuote) : priceAfter;
  const impactBps = moveBps(priceBefore, priceAfter) ?? 0;
  const lookback = lookbackSet(tape, trade, defaults);
  const lookbackStartPrice =
    lookback.trades[0] !== undefined
      ? asNumber(lookback.trades[0].priceQuote)
      : previous
        ? asNumber(previous.priceQuote)
        : null;
  const lookbackReturnBps =
    lookbackStartPrice !== null ? moveBps(lookbackStartPrice, priceBefore) : null;
  const lookbackPrices = [
    ...lookback.trades.map((row) => asNumber(row.priceQuote)),
    priceBefore,
  ].filter((value) => value > 0);
  const localHigh = lookbackPrices.length > 0 ? Math.max(...lookbackPrices) : null;
  const localLow = lookbackPrices.length > 0 ? Math.min(...lookbackPrices) : null;
  const lookbackPriceable = lookbackReturnBps !== null && lookback.trades.length > 0;

  const followOn = measureWindow(
    tape,
    trade,
    defaults.followOnWindowSeconds,
    defaults,
    nowUnix,
  );
  const followOnFast = measureWindow(
    tape,
    trade,
    defaults.followOnFastSeconds,
    defaults,
    nowUnix,
  );
  const followOnMid = measureWindow(
    tape,
    trade,
    defaults.followOnMidSeconds,
    defaults,
    nowUnix,
  );
  const followOnSellFast = measureWindow(
    tape,
    trade,
    defaults.followOnSellFastSeconds,
    defaults,
    nowUnix,
  );
  const baseline = baselineStats(
    tape,
    trade,
    defaults.followOnWindowSeconds,
    defaults,
  );
  const lookbackBaseline = baselineStats(
    tape,
    trade,
    defaults.lookbackSeconds,
    defaults,
  );
  const thinBaseline = baseline.trades < DEFAULT_THIN_BASELINE_TRADES;
  const lookbackThin = lookback.trades.length < DEFAULT_LOOKBACK_THIN_TRADES;
  const tradeQuote = asNumber(trade.quoteAmount);
  const supplyShareBps =
    asNumber(supply) > 0
      ? Math.round((asNumber(trade.tokenAmount) / asNumber(supply)) * 10_000)
      : 0;

  const nearHigh =
    localHigh !== null &&
    priceBefore >= localHigh * (1 - DEFAULT_NEAR_EXTREME_BPS / 10_000);
  const nearLow =
    localLow !== null &&
    priceBefore <= localLow * (1 + DEFAULT_NEAR_EXTREME_BPS / 10_000);
  const strength =
    lookbackPriceable &&
    lookbackReturnBps !== null &&
    (lookbackReturnBps >= DEFAULT_STRENGTH_RETURN_BPS ||
      (nearHigh && lookbackReturnBps >= DEFAULT_STRENGTH_NEAR_EXTREME_RETURN_BPS)) &&
    (lookbackThin || lookbackBaseline.buyQuote >= lookbackBaseline.sellQuote);
  const dip =
    lookbackPriceable &&
    lookbackReturnBps !== null &&
    (lookbackReturnBps <= DEFAULT_DIP_RETURN_BPS ||
      (nearLow && lookbackReturnBps <= DEFAULT_DIP_NEAR_EXTREME_RETURN_BPS)) &&
    (lookbackThin || lookbackBaseline.sellQuote >= lookbackBaseline.buyQuote);

  const labels: TradeEffectLabel[] = [];
  if (trade.side === "sell" && strength) {
    labels.push("sold-into-strength");
  }
  if (trade.side === "sell" && dip) {
    labels.push("sold-into-dip");
  }

  const holdEnd = trade.timestampUnix + defaults.absorbHoldSeconds;
  const absorbHoldComplete = nowUnix >= holdEnd;
  if (trade.side === "buy" && dip && absorbHoldComplete && localLow !== null) {
    const lookbackSellQuote = lookback.trades
      .filter((row) => row.side === "sell" && row.wallet !== trade.wallet)
      .reduce((sum, row) => sum + asNumber(row.quoteAmount), 0);
    const material =
      tradeQuote >= DEFAULT_ABSORB_SIZE_OF_LOOKBACK_SELLS * lookbackSellQuote ||
      (lookbackThin && supplyShareBps >= DEFAULT_ABSORB_THIN_SUPPLY_BPS);
    const holdTrades = tape.filter((row) => {
      const inHold = inPostWindow(row, trade, defaults.absorbHoldSeconds);
      return inHold === true;
    });
    const holdPrices = [
      priceAfter,
      ...holdTrades.map((row) => asNumber(row.priceQuote)),
    ];
    const holdLow = Math.min(...holdPrices);
    const holdEndPrice = holdPrices.at(-1) ?? priceAfter;
    const dipStart = lookbackStartPrice ?? priceBefore;
    const heldLow =
      holdLow >= localLow * (1 - DEFAULT_ABSORB_NEW_LOW_BPS / 10_000);
    const recovered =
      dipStart > localLow &&
      (holdEndPrice - localLow) / (dipStart - localLow) >=
        DEFAULT_ABSORB_RECOVERY_FRACTION;
    if (material && (heldLow || recovered)) {
      labels.push("absorbed-dip");
    }
  }

  const pendingFollow = !followOn.complete;
  if (
    trade.side === "buy" &&
    followOn.complete &&
    followOn.buyWallets >= DEFAULT_FOLLOW_ON_MIN_WALLETS &&
    asNumber(followOn.buyQuote) >=
      followFloor(baseline.buyQuote, tradeQuote, thinBaseline, defaults) &&
    asNumber(followOn.buyQuote) > asNumber(followOn.sellQuote)
  ) {
    labels.push("follow-on-buy-volume");
  }
  if (
    trade.side === "sell" &&
    followOn.complete &&
    followOn.sellWallets >= DEFAULT_FOLLOW_ON_MIN_WALLETS &&
    asNumber(followOn.sellQuote) >=
      followFloor(baseline.sellQuote, tradeQuote, thinBaseline, defaults) &&
    asNumber(followOn.sellQuote) > asNumber(followOn.buyQuote)
  ) {
    labels.push("follow-on-sell-volume");
  }

  if (trade.side === "sell" && followOn.complete) {
    const moved =
      impactBps <= DEFAULT_CASCADE_IMPACT_BPS ||
      supplyShareBps >= DEFAULT_CASCADE_SUPPLY_BPS ||
      tradeQuote >= DEFAULT_CASCADE_SIZE_SOL;
    const followSell = asNumber(followOn.sellQuote);
    const enoughSellers =
      followOn.sellWallets >= DEFAULT_CASCADE_MIN_WALLETS &&
      followSell >= Math.max(tradeQuote, DEFAULT_CASCADE_FOLLOW_FLOOR_SOL);
    const windowTrades = tape.filter(
      (row) => inPostWindow(row, trade, defaults.cascadeWindowSeconds) === true,
    );
    const endPrice = windowTrades.at(-1)
      ? asNumber(windowTrades.at(-1)!.priceQuote)
      : priceAfter;
    const windowLow = Math.min(
      priceAfter,
      ...windowTrades.map((row) => asNumber(row.priceQuote)),
    );
    const continued =
      (moveBps(priceAfter, endPrice) ?? 0) <= -DEFAULT_CASCADE_DROP_FROM_POST_BPS ||
      (moveBps(priceBefore, windowLow) ?? 0) <= -DEFAULT_CASCADE_DROP_FROM_PRE_BPS;
    const sellByWallet = new Map<string, number>();
    for (const row of windowTrades) {
      if (row.wallet === trade.wallet || row.side !== "sell" || isDust(row, defaults)) {
        continue;
      }
      sellByWallet.set(
        row.wallet,
        (sellByWallet.get(row.wallet) ?? 0) + asNumber(row.quoteAmount),
      );
    }
    const maxShare =
      followSell > 0
        ? Math.max(0, ...sellByWallet.values()) / followSell
        : 1;
    const laterSells = windowTrades.filter(
      (row) =>
        row.wallet !== trade.wallet &&
        row.side === "sell" &&
        !isDust(row, defaults),
    );
    const firstHalf = laterSells.filter(
      (row) => row.timestampUnix <= trade.timestampUnix + 15,
    ).length;
    const secondHalf = laterSells.filter(
      (row) => row.timestampUnix > trade.timestampUnix + 15,
    ).length;
    const accelerated =
      laterSells.length < DEFAULT_CASCADE_ACCEL_MIN_SELLS ||
      secondHalf >= firstHalf;
    if (
      moved &&
      enoughSellers &&
      continued &&
      maxShare <= DEFAULT_CASCADE_MAX_WALLET_SHARE &&
      accelerated
    ) {
      labels.push("triggered-cascade");
    }
  }

  const lookbackLabelReady =
    labels.includes("sold-into-strength") ||
    labels.includes("sold-into-dip") ||
    labels.includes("absorbed-dip");
  const pending =
    (trade.side === "buy" && dip && !absorbHoldComplete) ||
    (pendingFollow && !lookbackLabelReady);

  return {
    priceBefore: asDecimal(priceBefore),
    priceAfter: asDecimal(priceAfter),
    impactBps,
    lookbackSeconds: defaults.lookbackSeconds,
    lookbackUsedTradeFallback: lookback.usedFallback,
    lookbackReturnBps,
    lookbackPriceable,
    followOn,
    followOnFast,
    followOnMid,
    followOnSellFast,
    absorbHoldComplete,
    labels,
    primaryLabel: pending ? null : pickPrimary(labels),
    pending,
  };
}
