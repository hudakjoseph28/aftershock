import type { ChartPoint, HolderGroup, LaunchConfig } from "@/lib/drydock/contract";
import { formatUiAmount, parseUiAmount } from "@/lib/drydock/amounts";
import {
  advanceClock,
  chartPoint,
  cloneSession,
  createDesignSession,
  currentMarketCap,
  currentPrice,
  defaultDesignHolders,
  executeTrade,
  seedDesignCurveFromHolders,
  toPoolState,
  type SimSession,
} from "@/lib/drydock/session";
import { buildCandles, defaultCandleInterval } from "./candles";
import { compilePlan, compilePlanToSteps, planHash, type CompiledClip } from "./compiler";
import { LAUNCH_PLAN_DISCLAIMER } from "./disclaimer";
import { generateBackgroundTape } from "./generator";
import {
  applyScenarioToPlan,
  normalizeScenario,
  publicScenario,
} from "./scenario";
import { resolveFlowConfig } from "./shapes";
import type {
  BackgroundIntent,
  CreatorLedger,
  LaunchPlanRequest,
  LaunchPlanResult,
  OrdinaryBuyerImpact,
  QuoteSplit,
  SkippedIntent,
  TaggedFill,
  UntriggeredRung,
} from "./types";
import {
  CREATOR_GROUP_ID,
  ORDINARY_BUYER_GROUP_ID,
} from "./types";

export function runLaunchPlan(request: LaunchPlanRequest): LaunchPlanResult {
  const launch = request.launch;
  const flow = resolveFlowConfig(request.flow);
  const scenario = normalizeScenario(request.scenario);
  const plan = applyScenarioToPlan(request.plan, launch, scenario);
  const tape = generateBackgroundTape(launch, flow, request.scenario);
  const clips = compilePlan(plan);
  const session = createDesignSession(
    launch,
    request.holderGroups && request.holderGroups.length > 0
      ? request.holderGroups
      : defaultDesignHolders(launch),
    request.clockStartUnix,
  );
  seedDesignCurveFromHolders(session);
  ensureCreator(session);

  const startUnix = session.clockUnix;
  const horizon = flow.horizonSeconds ?? 720;
  const chart: ChartPoint[] = [chartPoint(session)];
  const fills: TaggedFill[] = [];
  const skippedBackground: SkippedIntent[] = [];
  const untriggered: UntriggeredRung[] = [];
  const pending = clips.map((clip) => ({ clip, fired: false, armedAt: null as number | null }));
  let timeToBondSeconds: number | null = session.migrated ? 0 : null;

  const fireDueClips = (elapsed: number) => {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const item of pending) {
        if (item.fired) continue;
        if (!clipReady(session, item.clip, elapsed, item.armedAt, pending)) continue;
        item.fired = true;
        progressed = true;
        if (item.clip.sliceIndex === 0) {
          for (const sibling of pending) {
            if (sibling.clip.rungId === item.clip.rungId && sibling.armedAt === null) {
              sibling.armedAt = elapsed;
            }
          }
        }
        const tagged = executeCreatorClip(session, item.clip, elapsed, startUnix);
        if (tagged) {
          fills.push(tagged);
          chart.push(chartPoint(session));
          if (session.migrated && timeToBondSeconds === null) {
            timeToBondSeconds = elapsed;
          }
        } else {
          untriggered.push({
            rungId: item.clip.rungId,
            label: item.clip.label,
            reason: "clip could not fill",
            sliceIndex: item.clip.sliceIndex,
          });
        }
      }
    }
  };

  fireDueClips(0);

  for (const intent of tape.intents) {
    const elapsed = Math.max(0, intent.tSeconds);
    advanceTo(session, startUnix, elapsed);
    fireDueClips(elapsed);
    const crowd = executeCrowdIntent(session, intent, elapsed, startUnix);
    if (crowd.fill) {
      fills.push(crowd.fill);
      chart.push(chartPoint(session));
      if (session.migrated && timeToBondSeconds === null) {
        timeToBondSeconds = elapsed;
      }
    } else if (crowd.skip) {
      skippedBackground.push(crowd.skip);
    }
    fireDueClips(elapsed);
  }

  advanceTo(session, startUnix, horizon);
  fireDueClips(horizon);

  for (const item of pending) {
    if (!item.fired) {
      untriggered.push({
        rungId: item.clip.rungId,
        label: item.clip.label,
        reason: untriggeredReason(item.clip, session, horizon),
        sliceIndex: item.clip.sliceIndex,
      });
    }
  }

  const ordinaryBuyQuote =
    request.ordinaryBuyQuote ?? defaultOrdinaryBuy(launch);
  const ordinaryBuyer = measureOrdinaryBuyer(
    launch,
    request.holderGroups,
    request.clockStartUnix,
    session,
    ordinaryBuyQuote,
  );

  const interval =
    request.candleIntervalSeconds ?? defaultCandleInterval(horizon);

  const quotes = quoteSplit(fills);
  return {
    disclaimer: LAUNCH_PLAN_DISCLAIMER,
    fakeMoney: true,
    seed: flow.seed,
    shape: flow.shape,
    scenario: publicScenario(scenario),
    planHash: planHash(plan, flow.seed, flow.shape, publicScenario(scenario)),
    planName: plan?.name ?? "No disclosed rungs",
    candles: buildCandles(
      fills,
      startUnix,
      horizon,
      interval,
      chart[0]?.price ?? currentPrice(session),
    ),
    chart,
    fills,
    creator: creatorLedger(session, quotes),
    quotes,
    timeToBondSeconds,
    bonded: session.migrated,
    ordinaryBuyer,
    untriggeredRungs: untriggered,
    skippedBackground,
    compiledSteps: compilePlanToSteps(plan),
    backgroundTape: tape.intents,
    poolAfter: toPoolState(session),
    holderGroupsAfter: session.holders,
  };
}

function clipReady(
  session: SimSession,
  clip: CompiledClip,
  elapsed: number,
  armedAt: number | null,
  pending: Array<{ clip: CompiledClip; fired: boolean; armedAt: number | null }>,
): boolean {
  if (clip.sliceIndex > 0) {
    const parent = pending.find(
      (item) => item.clip.rungId === clip.rungId && item.clip.sliceIndex === 0,
    );
    if (!parent?.fired || armedAt === null) return false;
    if (elapsed + 1e-9 < armedAt + clip.sliceIndex * clip.intervalSeconds) {
      return false;
    }
    if (
      clip.trigger.type === "market-cap-at-or-above" ||
      clip.trigger.type === "market-cap-at-or-below" ||
      clip.trigger.type === "at-bond"
    ) {
      return triggerTrue(session, clip.trigger, elapsed);
    }
    return true;
  }
  return triggerTrue(session, clip.trigger, elapsed);
}

function triggerTrue(
  session: SimSession,
  trigger: CompiledClip["trigger"],
  elapsed: number,
): boolean {
  switch (trigger.type) {
    case "launch":
      return elapsed >= 0;
    case "elapsed-seconds":
      return elapsed + 1e-9 >= trigger.seconds;
    case "market-cap-at-or-above":
      return Number(currentMarketCap(session)) >= Number(trigger.marketCapQuote);
    case "market-cap-at-or-below":
      return Number(currentMarketCap(session)) <= Number(trigger.marketCapQuote);
    case "at-bond":
      return session.migrated || session.curveComplete;
    default:
      return false;
  }
}

function executeCreatorClip(
  session: SimSession,
  clip: CompiledClip,
  elapsed: number,
  startUnix: number,
): TaggedFill | null {
  try {
    const fill = tradeFromSize(session, CREATOR_GROUP_ID, clip.side, clip.size);
    fill.stepId = clip.clipId;
    return {
      ...fill,
      actor: "creator",
      tSeconds: elapsed,
      tUnix: startUnix + elapsed,
      source: "plan",
      rungId: clip.rungId,
      sliceIndex: clip.sliceIndex,
    };
  } catch {
    return null;
  }
}

function executeCrowdIntent(
  session: SimSession,
  intent: BackgroundIntent,
  elapsed: number,
  startUnix: number,
): { fill?: TaggedFill; skip?: SkippedIntent } {
  try {
    if (intent.side === "sell") {
      const group = session.holders.find((item) => item.id === intent.actorGroupId);
      const bag = group
        ? parseUiAmount(group.tokenAmount, session.baseDecimals)
        : BigInt(0);
      if (bag <= BigInt(0)) {
        return { skip: { id: intent.id, reason: "crowd wallet has no inventory" } };
      }
      const fill = executeTrade(
        session,
        intent.actorGroupId,
        "sell",
        undefined,
        undefined,
        5000,
      );
      fill.stepId = intent.id;
      return {
        fill: {
          ...fill,
          actor: "crowd",
          tSeconds: elapsed,
          tUnix: startUnix + elapsed,
          source: "generated",
        },
      };
    }
    const fill = executeTrade(
      session,
      intent.actorGroupId,
      "buy",
      intent.amountQuote,
    );
    fill.stepId = intent.id;
    return {
      fill: {
        ...fill,
        actor: "crowd",
        tSeconds: elapsed,
        tUnix: startUnix + elapsed,
        source: "generated",
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { skip: { id: intent.id, reason } };
  }
}

function tradeFromSize(
  session: SimSession,
  actorGroupId: string,
  side: "buy" | "sell",
  size: CompiledClip["size"],
) {
  if (side === "buy") {
    if (size.kind === "quote") {
      return executeTrade(session, actorGroupId, "buy", size.amount);
    }
    throw new Error("creator buys are sized in quote");
  }
  if (size.kind === "bag-share-bps") {
    return executeTrade(
      session,
      actorGroupId,
      "sell",
      undefined,
      undefined,
      size.bps,
    );
  }
  if (size.kind === "base") {
    return executeTrade(session, actorGroupId, "sell", undefined, size.amount);
  }
  const tokens = quoteToBaseGuess(session, size.amount);
  return executeTrade(session, actorGroupId, "sell", undefined, tokens);
}

function quoteToBaseGuess(session: SimSession, quoteAmount: string): string {
  const price = Number(currentPrice(session));
  const quote = Number(quoteAmount);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quote)) {
    return "0";
  }
  const base = quote / price;
  return formatUiAmount(
    parseUiAmount(base.toFixed(session.baseDecimals), session.baseDecimals),
    session.baseDecimals,
  );
}

function advanceTo(session: SimSession, startUnix: number, elapsed: number): void {
  const target = startUnix + elapsed;
  const delta = target - session.clockUnix;
  if (delta > 0) advanceClock(session, delta);
}

function ensureCreator(session: SimSession): void {
  if (session.holders.some((group) => group.id === CREATOR_GROUP_ID)) return;
  session.holders.push({
    id: CREATOR_GROUP_ID,
    kind: "dev-bag",
    label: "Dev bag",
    tokenAmount: "0",
    supplyShareBps: 0,
    walletCount: 1,
    isPoolInventory: false,
  });
}

function creatorLedger(session: SimSession, quotes: QuoteSplit): CreatorLedger {
  const group = session.holders.find((item) => item.id === CREATOR_GROUP_ID);
  return {
    costQuote: quotes.creatorQuoteIn,
    proceedsQuote: quotes.creatorQuoteOut,
    remainingBag: group?.tokenAmount ?? "0",
    remainingShareBps: group?.supplyShareBps ?? 0,
  };
}

function quoteSplit(fills: TaggedFill[]): QuoteSplit {
  let creatorIn = 0;
  let crowdIn = 0;
  let creatorOut = 0;
  let crowdOut = 0;
  for (const fill of fills) {
    if (fill.side === "buy") {
      if (fill.actor === "creator") creatorIn += Number(fill.amountIn);
      else crowdIn += Number(fill.amountIn);
    } else if (fill.side === "sell") {
      if (fill.actor === "creator") creatorOut += Number(fill.amountOut);
      else crowdOut += Number(fill.amountOut);
    }
  }
  return {
    creatorQuoteIn: trim(creatorIn),
    crowdQuoteIn: trim(crowdIn),
    creatorQuoteOut: trim(creatorOut),
    crowdQuoteOut: trim(crowdOut),
  };
}

function measureOrdinaryBuyer(
  launch: LaunchConfig,
  holderGroups: HolderGroup[] | undefined,
  clockStartUnix: number | undefined,
  endSession: SimSession,
  buyQuote: string,
): OrdinaryBuyerImpact {
  const open = createDesignSession(
    launch,
    holderGroups && holderGroups.length > 0
      ? holderGroups
      : defaultDesignHolders(launch),
    clockStartUnix,
  );
  seedDesignCurveFromHolders(open);
  let tokensBought = "0";
  try {
    const bought = executeTrade(open, ORDINARY_BUYER_GROUP_ID, "buy", buyQuote);
    tokensBought = bought.amountOut;
  } catch {
    tokensBought = "0";
  }

  const endBuy = cloneSession(endSession);
  let freshBuyImpactBps = 0;
  try {
    const fresh = executeTrade(endBuy, ORDINARY_BUYER_GROUP_ID, "buy", buyQuote);
    freshBuyImpactBps = fresh.priceImpact.impactBps;
  } catch {
    freshBuyImpactBps = 0;
  }

  const endSell = cloneSession(endSession);
  let quoteIfSold = "0";
  let sellImpactBps = 0;
  if (tokensBought !== "0") {
    endSell.holders.push({
      id: ORDINARY_BUYER_GROUP_ID,
      kind: "retail",
      label: "Ordinary buyer",
      tokenAmount: tokensBought,
      supplyShareBps: 0,
      walletCount: 1,
      isPoolInventory: false,
    });
    try {
      const sold = executeTrade(
        endSell,
        ORDINARY_BUYER_GROUP_ID,
        "sell",
        undefined,
        tokensBought,
      );
      quoteIfSold = sold.amountOut;
      sellImpactBps = sold.priceImpact.impactBps;
    } catch {
      quoteIfSold = "0";
    }
  }

  const pnl = Number(quoteIfSold) - Number(buyQuote);
  return {
    buyQuote,
    tokensBoughtAtOpen: tokensBought,
    quoteIfSoldAtEnd: quoteIfSold,
    pnlQuote: trim(pnl),
    sellImpactBps,
    freshBuyImpactBps,
  };
}

function defaultOrdinaryBuy(launch: LaunchConfig): string {
  const threshold = Number(
    formatUiAmount(BigInt(launch.migrationQuoteThreshold), launch.quoteDecimals),
  );
  if (launch.quoteAsset === "USDC") {
    return threshold >= 1000 ? "10" : "1";
  }
  return threshold >= 2 ? "0.1" : "0.01";
}

function untriggeredReason(
  clip: CompiledClip,
  session: SimSession,
  horizon: number,
): string {
  if (clip.trigger.type === "at-bond" && !session.migrated) {
    return "curve did not bond";
  }
  if (clip.trigger.type === "elapsed-seconds" && clip.trigger.seconds > horizon) {
    return "delay is past the rehearsal horizon";
  }
  if (clip.trigger.type === "market-cap-at-or-above") {
    return "market cap never reached the rung";
  }
  if (clip.trigger.type === "market-cap-at-or-below") {
    return "market cap never fell to the rung";
  }
  return "trigger not met";
}

function trim(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return value.toFixed(9).replace(/\.?0+$/, "") || "0";
}
