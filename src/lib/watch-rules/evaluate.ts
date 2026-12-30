/**
 * Pure watch-rule evaluator.
 *
 * Inputs are a rule and a window of observed trades or price points.
 * Output is whether the rule fired, matching evidence, and a sentence.
 * No I/O, no signing, no execution, no exit actions.
 */

import {
  WATCH_RULE_ACTION,
  type ObservationWindow,
  type ObservedPricePoint,
  type ObservedTrade,
  type WatchCondition,
  type WatchEvidence,
  type WatchPriceEvidence,
  type WatchRule,
  type WatchRuleEvaluation,
  type WatchTradeEvidence,
} from "./types";

export class WatchRuleError extends Error {
  readonly code = "invalid-request" as const;

  constructor(message: string) {
    super(message);
    this.name = "WatchRuleError";
  }
}

const EXIT_ACTIONS = new Set([
  "exit",
  "exit-fully",
  "exit-partially",
  "exit_fully",
  "exit_partially",
  "sell",
  "sell-all",
]);

export function evaluateWatchRule(
  rule: WatchRule,
  observations: ObservationWindow,
): WatchRuleEvaluation {
  const normalized = normalizeRule(rule);
  const window = normalizeWindow(observations);
  switch (normalized.condition.type) {
    case "wallet-sells-supply-share":
      return evaluateWalletSupplyShare(normalized, window);
    case "watched-wallets-sell":
      return evaluateWatchedWallets(normalized, window);
    case "price-drop":
      return evaluatePriceDrop(normalized, window);
  }
}

export function evaluateWatchRules(
  rules: WatchRule[],
  observations: ObservationWindow,
): WatchRuleEvaluation[] {
  if (!Array.isArray(rules) || rules.length === 0) {
    throw new WatchRuleError("Provide at least one watch rule.");
  }
  if (rules.length > 32) {
    throw new WatchRuleError("Evaluate at most 32 watch rules at a time.");
  }
  return rules.map((rule) => evaluateWatchRule(rule, observations));
}

function normalizeRule(rule: WatchRule): WatchRule & { action: "alert" } {
  if (!rule || typeof rule !== "object") {
    throw new WatchRuleError("A watch rule is required.");
  }
  const action = rule.action ?? WATCH_RULE_ACTION;
  if (typeof action === "string" && EXIT_ACTIONS.has(action)) {
    throw new WatchRuleError(
      "Watch rules are alerts only. Exit actions are not supported.",
    );
  }
  if (action !== WATCH_RULE_ACTION) {
    throw new WatchRuleError("Watch rule action must be alert.");
  }
  if (!rule.condition || typeof rule.condition !== "object") {
    throw new WatchRuleError("A watch rule needs a condition.");
  }
  const condition = normalizeCondition(rule.condition);
  return {
    id: optionalId(rule.id),
    name: optionalId(rule.name),
    condition,
    action: WATCH_RULE_ACTION,
  };
}

function normalizeCondition(condition: WatchCondition): WatchCondition {
  switch (condition.type) {
    case "wallet-sells-supply-share": {
      const wallet = requiredText(condition.wallet, "wallet");
      const minPercent = requiredPercent(condition.minPercent, "minPercent");
      return { type: condition.type, wallet, minPercent };
    }
    case "watched-wallets-sell": {
      if (!Array.isArray(condition.wallets) || condition.wallets.length === 0) {
        throw new WatchRuleError("Watched-wallet rules need at least one wallet.");
      }
      if (condition.wallets.length > 64) {
        throw new WatchRuleError("Watch at most 64 wallets in one rule.");
      }
      const wallets = condition.wallets.map((wallet, index) =>
        requiredText(wallet, `wallets[${index}]`),
      );
      const minAmount = requiredAmount(condition.minAmount, "minAmount");
      const withinSeconds = requiredPositiveNumber(
        condition.withinSeconds,
        "withinSeconds",
      );
      return { type: condition.type, wallets, minAmount, withinSeconds };
    }
    case "price-drop": {
      const minPercent = requiredPercent(condition.minPercent, "minPercent");
      return { type: condition.type, minPercent };
    }
    default:
      throw new WatchRuleError(
        "Unsupported watch condition. Use wallet-sells-supply-share, watched-wallets-sell, or price-drop.",
      );
  }
}

function normalizeWindow(observations: ObservationWindow): {
  supply: number | null;
  trades: ObservedTrade[];
  prices: ObservedPricePoint[];
} {
  if (!observations || typeof observations !== "object") {
    throw new WatchRuleError("An observation window is required.");
  }
  const trades = Array.isArray(observations.trades) ? observations.trades : [];
  const prices = Array.isArray(observations.prices) ? observations.prices : [];
  if (trades.length > 5000 || prices.length > 5000) {
    throw new WatchRuleError("Observation windows are limited to 5000 points.");
  }
  return {
    supply:
      observations.supply === undefined
        ? null
        : parsePositive(observations.supply, "supply"),
    trades: trades.map((trade, index) => normalizeTrade(trade, index)),
    prices: prices.map((point, index) => normalizePrice(point, index)),
  };
}

function normalizeTrade(trade: ObservedTrade, index: number): ObservedTrade {
  if (!trade || typeof trade !== "object") {
    throw new WatchRuleError(`trades[${index}] is invalid.`);
  }
  if (trade.side !== "buy" && trade.side !== "sell") {
    throw new WatchRuleError(`trades[${index}].side must be buy or sell.`);
  }
  return {
    id: optionalId(trade.id),
    wallet: requiredText(trade.wallet, `trades[${index}].wallet`),
    side: trade.side,
    amountBase: requiredAmount(trade.amountBase, `trades[${index}].amountBase`),
    tSeconds: requiredFinite(trade.tSeconds, `trades[${index}].tSeconds`),
    price:
      trade.price === undefined
        ? undefined
        : requiredAmount(trade.price, `trades[${index}].price`),
  };
}

function normalizePrice(
  point: ObservedPricePoint,
  index: number,
): ObservedPricePoint {
  if (!point || typeof point !== "object") {
    throw new WatchRuleError(`prices[${index}] is invalid.`);
  }
  return {
    tSeconds: requiredFinite(point.tSeconds, `prices[${index}].tSeconds`),
    price: requiredAmount(point.price, `prices[${index}].price`),
  };
}

function evaluateWalletSupplyShare(
  rule: WatchRule & { action: "alert" },
  window: { supply: number | null; trades: ObservedTrade[] },
): WatchRuleEvaluation {
  const condition = rule.condition;
  if (condition.type !== "wallet-sells-supply-share") {
    throw new WatchRuleError("Expected a wallet supply-share condition.");
  }
  if (window.supply === null) {
    throw new WatchRuleError(
      "Supply is required to evaluate a wallet supply-share rule.",
    );
  }
  const matching = window.trades.filter(
    (trade) => trade.side === "sell" && trade.wallet === condition.wallet,
  );
  const soldAmount = matching.reduce(
    (sum, trade) => sum + Number(trade.amountBase),
    0,
  );
  const soldPercent = (soldAmount / window.supply) * 100;
  const fired = soldPercent + 1e-12 >= condition.minPercent;
  const evidence: WatchEvidence | null = fired
    ? {
        conditionType: condition.type,
        trades: matching.map(toTradeEvidence),
        prices: [],
        measured: {
          soldAmount: formatAmount(soldAmount),
          soldPercentOfSupply: roundPercent(soldPercent),
        },
      }
    : null;
  const wallet = condition.wallet;
  const soldLabel = formatPercent(soldPercent);
  const threshold = formatPercent(condition.minPercent);
  const alert = fired
    ? `Alert: wallet ${wallet} sold ${soldLabel}% of supply, at or above the ${threshold}% watch threshold.`
    : `No alert: wallet ${wallet} sold ${soldLabel}% of supply, below the ${threshold}% watch threshold.`;
  return result(rule, fired, alert, evidence);
}

function evaluateWatchedWallets(
  rule: WatchRule & { action: "alert" },
  window: { trades: ObservedTrade[] },
): WatchRuleEvaluation {
  const condition = rule.condition;
  if (condition.type !== "watched-wallets-sell") {
    throw new WatchRuleError("Expected a watched-wallets condition.");
  }
  const watched = new Set(condition.wallets);
  const sells = window.trades
    .filter((trade) => trade.side === "sell" && watched.has(trade.wallet))
    .slice()
    .sort((a, b) => a.tSeconds - b.tSeconds || a.wallet.localeCompare(b.wallet));
  const threshold = Number(condition.minAmount);
  let match: ObservedTrade[] | null = null;
  let matchAmount = 0;
  let left = 0;
  let running = 0;
  for (let right = 0; right < sells.length; right += 1) {
    running += Number(sells[right].amountBase);
    while (
      left <= right &&
      sells[right].tSeconds - sells[left].tSeconds > condition.withinSeconds
    ) {
      running -= Number(sells[left].amountBase);
      left += 1;
    }
    if (running + 1e-12 >= threshold) {
      match = sells.slice(left, right + 1);
      matchAmount = running;
      break;
    }
  }
  const fired = match !== null;
  const evidence: WatchEvidence | null = match
    ? {
        conditionType: condition.type,
        trades: match.map(toTradeEvidence),
        prices: [],
        measured: {
          soldAmount: formatAmount(matchAmount),
          windowSeconds: condition.withinSeconds,
          windowStartSeconds: match[0].tSeconds,
          windowEndSeconds: match[match.length - 1].tSeconds,
        },
      }
    : null;
  const amountLabel = formatAmount(fired ? matchAmount : totalSold(sells));
  const alert = fired
    ? `Alert: watched wallets sold ${amountLabel} tokens within ${condition.withinSeconds} seconds, at or above the ${condition.minAmount} watch threshold.`
    : `No alert: watched wallets did not sell ${condition.minAmount} tokens within ${condition.withinSeconds} seconds.`;
  return result(rule, fired, alert, evidence);
}

function evaluatePriceDrop(
  rule: WatchRule & { action: "alert" },
  window: { trades: ObservedTrade[]; prices: ObservedPricePoint[] },
): WatchRuleEvaluation {
  const condition = rule.condition;
  if (condition.type !== "price-drop") {
    throw new WatchRuleError("Expected a price-drop condition.");
  }
  const points = collectPrices(window.trades, window.prices);
  let peak: WatchPriceEvidence | null = null;
  let trough: WatchPriceEvidence | null = null;
  let dropPercent = 0;
  for (const point of points) {
    const price = Number(point.price);
    if (!peak || price > Number(peak.price)) {
      peak = point;
    }
    if (peak) {
      const drop = ((Number(peak.price) - price) / Number(peak.price)) * 100;
      if (drop > dropPercent) {
        dropPercent = drop;
        trough = point;
      }
    }
  }
  const fired =
    peak !== null &&
    trough !== null &&
    dropPercent + 1e-12 >= condition.minPercent;
  const evidence: WatchEvidence | null =
    fired && peak && trough
      ? {
          conditionType: condition.type,
          trades: [],
          prices: [peak, trough],
          measured: {
            startPrice: peak.price,
            endPrice: trough.price,
            dropPercent: roundPercent(dropPercent),
            windowStartSeconds: peak.tSeconds,
            windowEndSeconds: trough.tSeconds,
          },
        }
      : null;
  const dropLabel = formatPercent(dropPercent);
  const threshold = formatPercent(condition.minPercent);
  const alert = fired
    ? `Alert: price dropped ${dropLabel}% from ${peak!.price} to ${trough!.price}, at or above the ${threshold}% watch threshold.`
    : `No alert: price dropped ${dropLabel}%, below the ${threshold}% watch threshold.`;
  return result(rule, fired, alert, evidence);
}

function collectPrices(
  trades: ObservedTrade[],
  prices: ObservedPricePoint[],
): WatchPriceEvidence[] {
  const points: WatchPriceEvidence[] = [];
  for (const point of prices) {
    points.push({ tSeconds: point.tSeconds, price: point.price });
  }
  for (const trade of trades) {
    if (trade.price !== undefined) {
      points.push({ tSeconds: trade.tSeconds, price: trade.price });
    }
  }
  return points.sort(
    (a, b) => a.tSeconds - b.tSeconds || Number(a.price) - Number(b.price),
  );
}

function result(
  rule: WatchRule & { action: "alert" },
  fired: boolean,
  alert: string,
  evidence: WatchEvidence | null,
): WatchRuleEvaluation {
  return {
    fired,
    action: WATCH_RULE_ACTION,
    alert,
    evidence,
    ruleId: rule.id,
    conditionType: rule.condition.type,
  };
}

function toTradeEvidence(trade: ObservedTrade): WatchTradeEvidence {
  return {
    id: trade.id,
    wallet: trade.wallet,
    side: trade.side,
    amountBase: trade.amountBase,
    tSeconds: trade.tSeconds,
    price: trade.price,
  };
}

function totalSold(trades: ObservedTrade[]): number {
  return trades.reduce((sum, trade) => sum + Number(trade.amountBase), 0);
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new WatchRuleError(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function optionalId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new WatchRuleError("Rule id and name must be non-empty strings.");
  }
  return value.trim();
}

function requiredPercent(value: unknown, field: string): number {
  const amount = requiredFinite(value, field);
  if (amount <= 0 || amount > 100) {
    throw new WatchRuleError(`${field} must be greater than 0 and at most 100.`);
  }
  return amount;
}

function requiredPositiveNumber(value: unknown, field: string): number {
  const amount = requiredFinite(value, field);
  if (amount <= 0) {
    throw new WatchRuleError(`${field} must be greater than 0.`);
  }
  return amount;
}

function requiredAmount(value: unknown, field: string): string {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new WatchRuleError(`${field} must be a decimal amount.`);
  }
  const text = String(value).trim();
  if (!/^\d{1,40}(\.\d{1,24})?$/.test(text) || Number(text) <= 0) {
    throw new WatchRuleError(`${field} must be a positive decimal amount.`);
  }
  return text;
}

function parsePositive(value: unknown, field: string): number {
  const text = requiredAmount(value, field);
  return Number(text);
}

function requiredFinite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new WatchRuleError(`${field} must be a finite number.`);
  }
  return value;
}

function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(12).replace(/\.?0+$/, "");
  return text === "-0" ? "0" : text;
}

function roundPercent(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function formatPercent(value: number): string {
  return formatAmount(roundPercent(value));
}
