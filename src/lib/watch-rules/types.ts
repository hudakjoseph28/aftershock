/**
 * Aftershock watch-rule types.
 *
 * Analysis only. Rules raise alerts. There are no exit actions,
 * no signing, and no execution.
 */

export const WATCH_RULE_ACTION = "alert" as const;
export type WatchRuleAction = typeof WATCH_RULE_ACTION;

export type WatchConditionType =
  | "wallet-sells-supply-share"
  | "watched-wallets-sell"
  | "price-drop";

/** Wallet X sells at least P percent of supply. */
export interface WalletSellsSupplyShareCondition {
  type: "wallet-sells-supply-share";
  wallet: string;
  /** P, in percent of total supply. */
  minPercent: number;
}

/** Watched wallets sell at least Y within Z seconds. */
export interface WatchedWalletsSellCondition {
  type: "watched-wallets-sell";
  wallets: string[];
  /** Y, token amount in UI units. */
  minAmount: string;
  /** Z, sliding window length in seconds. */
  withinSeconds: number;
}

/** Price drops at least P percent from a window high to a later price. */
export interface PriceDropCondition {
  type: "price-drop";
  /** P, in percent. */
  minPercent: number;
}

export type WatchCondition =
  | WalletSellsSupplyShareCondition
  | WatchedWalletsSellCondition
  | PriceDropCondition;

export interface WatchRule {
  id?: string;
  name?: string;
  condition: WatchCondition;
  /** Always `"alert"`. Omitted values are treated as alert. */
  action?: WatchRuleAction;
}

export interface ObservedTrade {
  id?: string;
  wallet: string;
  side: "buy" | "sell";
  /** Token amount in UI units. */
  amountBase: string;
  tSeconds: number;
  /** Quote-per-base UI price, when known. */
  price?: string;
}

export interface ObservedPricePoint {
  tSeconds: number;
  price: string;
}

export interface ObservationWindow {
  /** Total token supply in UI units. Required for supply-share rules. */
  supply?: string;
  trades?: ObservedTrade[];
  prices?: ObservedPricePoint[];
}

export interface WatchTradeEvidence {
  id?: string;
  wallet: string;
  side: "buy" | "sell";
  amountBase: string;
  tSeconds: number;
  price?: string;
}

export interface WatchPriceEvidence {
  tSeconds: number;
  price: string;
}

export interface WatchEvidence {
  conditionType: WatchConditionType;
  trades: WatchTradeEvidence[];
  prices: WatchPriceEvidence[];
  measured: {
    soldAmount?: string;
    soldPercentOfSupply?: number;
    windowSeconds?: number;
    windowStartSeconds?: number;
    windowEndSeconds?: number;
    startPrice?: string;
    endPrice?: string;
    dropPercent?: number;
  };
}

export interface WatchRuleEvaluation {
  fired: boolean;
  action: WatchRuleAction;
  /** Plain-English sentence describing the watch result. */
  alert: string;
  evidence: WatchEvidence | null;
  ruleId?: string;
  conditionType: WatchConditionType;
}

export interface WatchRulesRequest {
  rule?: WatchRule;
  rules?: WatchRule[];
  observations: ObservationWindow;
}

export interface WatchRulesResponse {
  disclaimer: string;
  fakeMoney: true;
  wallet: false;
  transactions: false;
  results: WatchRuleEvaluation[];
}

export const WATCH_RULES_DISCLAIMER =
  "Watch alerts only. Aftershock is an analysis tool. Rules do not exit, sign, or execute.";
