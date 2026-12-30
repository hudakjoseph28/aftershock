import { asNumber } from "@/lib/market-tape/numbers";
import type { TapeTrade, TradeEffects } from "@/lib/market-tape/types";

function pctFromBps(bps: number): string {
  return `${(Math.abs(bps) / 100).toFixed(1)}%`;
}

function signedPct(bps: number): string {
  const sign = bps > 0 ? "+" : bps < 0 ? "−" : "";
  return `${sign}${pctFromBps(bps)}`;
}

function mechanical(
  trade: TapeTrade,
  effects: TradeEffects,
  supplyShareBps: number,
): string {
  const verb = trade.side === "buy" ? "Bought" : "Sold";
  const share = (supplyShareBps / 100).toFixed(supplyShareBps >= 10 ? 2 : 4);
  return `${verb} ${trade.quoteAmount} SOL, ${share}% of supply. Price moved from ${effects.priceBefore} to ${effects.priceAfter} (${signedPct(effects.impactBps)}).`;
}

function lookbackPhrase(effects: TradeEffects): string {
  if (!effects.lookbackPriceable || effects.lookbackReturnBps === null) {
    return "Not enough earlier trades to price the lookback.";
  }
  const fallback = effects.lookbackUsedTradeFallback
    ? " using the last 8 trades because the 30-second lookback was thin"
    : ` over the prior ${effects.lookbackSeconds} seconds`;
  if (effects.lookbackReturnBps === 0) {
    return `price was little changed${fallback}`;
  }
  const direction = effects.lookbackReturnBps > 0 ? "up" : "down";
  return `price was ${direction} ${pctFromBps(effects.lookbackReturnBps)}${fallback}`;
}

export function explainTrade(
  trade: TapeTrade,
  effects: TradeEffects,
  supplyShareBps: number,
  remainingBag: string | null,
): string {
  void remainingBag;
  const first = mechanical(trade, effects, supplyShareBps);
  if (effects.pending) {
    return `${first} The post window is still open, so the effect reading is pending.`;
  }
  if (
    trade.side === "sell" &&
    !effects.lookbackPriceable &&
    effects.primaryLabel === null
  ) {
    return `${first} Not enough earlier trades to say whether the price was rising.`;
  }
  if (
    effects.labels.includes("sold-into-dip") &&
    effects.labels.includes("sold-into-strength")
  ) {
    return `${first} Sold while ${lookbackPhrase(effects)}.`;
  }
  switch (effects.primaryLabel) {
    case "triggered-cascade":
      return `${first} After this sell, ${effects.followOn.sellWallets} other wallets sold and the later tape kept falling within ${effects.followOn.windowSeconds} seconds.`;
    case "absorbed-dip":
      return `${first} This buy absorbed a dip: ${lookbackPhrase(effects)}, and ${effects.absorbHoldComplete ? "15 seconds later it had not made a new low" : "the hold window is pending"}.`;
    case "sold-into-dip":
      return `${first} This wallet sold into a dip: ${lookbackPhrase(effects)}.`;
    case "sold-into-strength":
      return `${first} This wallet sold into strength: ${lookbackPhrase(effects)}.`;
    case "follow-on-sell-volume":
      return `${first} After this sell, ${effects.followOn.sellWallets} other wallets sold ${effects.followOn.sellQuote} SOL within ${effects.followOn.windowSeconds} seconds.`;
    case "follow-on-buy-volume": {
      const fast =
        effects.followOnFast.complete &&
        effects.followOnFast.buyWallets >= 2
          ? effects.followOnFast.windowSeconds
          : effects.followOn.windowSeconds;
      return `${first} After this buy, ${effects.followOn.buyWallets} other wallets bought ${effects.followOn.buyQuote} SOL within ${fast} seconds.`;
    }
    default:
      if (
        trade.side === "sell" &&
        effects.lookbackPriceable &&
        effects.lookbackReturnBps !== null &&
        Math.abs(effects.lookbackReturnBps) < 500
      ) {
        return `${first} Sold while price was little changed.`;
      }
      return first;
  }
}

export function supplyShareFromAmount(
  tokenAmount: string,
  supply: string,
): number {
  const supplyN = asNumber(supply);
  if (supplyN <= 0) {
    return 0;
  }
  return Math.round((asNumber(tokenAmount) / supplyN) * 10_000);
}
