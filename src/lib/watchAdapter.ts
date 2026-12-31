import type { LiveTokenSnapshot } from "./engine/contract";
import type { WalletWatchResponse, WatchedTrade } from "./wallet-watch/watch";
import type { TokenAnalyticsResponse } from "./token-analytics/analytics";
import type {
  WatchRulesResponse,
  WatchRulesRequest,
} from "./watch-rules/types";

export type Trade = WatchedTrade;
export type Rule = { wallet: string; percent: number; since: number };
export type Feed = {
  connected: boolean;
  partial?: boolean;
  cursor?: string;
  trades: Trade[];
  wallets: Record<string, { balance?: string }>;
};
export const waiting: Feed = { connected: false, trades: [], wallets: {} };

export async function post<T>(
  route: string,
  body: unknown,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch("/v1/" + route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(route === "token-analytics" ? 120000 : 45000),
    ]),
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok || !data.ok)
    throw Error(data.error?.message || "Data unavailable");
  return data.value;
}

export function readAnalytics(mint: string, signal: AbortSignal) {
  return post<TokenAnalyticsResponse>(
    "token-analytics",
    { mint, topHolderLimit: 10, walletLimit: 50 },
    signal,
  );
}
export async function readWatch(
  mint: string,
  wallets: string[],
  signal: AbortSignal,
  previous: Feed = waiting,
  refresh = false,
): Promise<Feed> {
  if (!wallets.length) return waiting;
  try {
    const cursor = refresh ? undefined : previous.cursor;
    const data = await post<WalletWatchResponse>(
      cursor ? "wallet-watch/poll" : "wallet-watch",
      { mint, wallets, cursor, tradeLimit: 100 },
      signal,
    );
    if (data.mint !== mint) throw Error();
    const connected = data.freshness.tape.status !== "unknown";
    const byId = new Map(previous.trades.map((t) => [t.id, t]));
    const balances: Feed["wallets"] = {};
    for (const row of data.wallets) {
      if (!wallets.includes(row.wallet)) continue;
      balances[row.wallet] = { balance: row.remainingBag ?? undefined };
      for (const trade of row.trades)
        if (trade.wallet === row.wallet) byId.set(trade.id, trade);
    }
    const trades = [...byId.values()]
      .sort((a, b) => b.timestampUnix - a.timestampUnix)
      .slice(0, 2500);
    return {
      connected,
      partial: data.freshness.tape.status === "stale",
      cursor: connected ? data.cursor : previous.cursor,
      trades:
        trades.length === previous.trades.length &&
        trades.every((t, i) => t === previous.trades[i])
          ? previous.trades
          : trades,
      wallets: balances,
    };
  } catch {
    return { ...previous, connected: false, wallets: {} };
  }
}

// Each wallet has one rule. Bound observations by both the rule creation
// time and the rolling window so earlier sales cannot trigger new alerts.
export async function evaluateAlerts(
  supply: string,
  rules: Rule[],
  trades: Trade[],
  signal: AbortSignal,
  now = Date.now() / 1000,
) {
  const start = Math.floor(now) - 60;
  const since = new Map(rules.map((r) => [r.wallet, r.since]));
  const body: WatchRulesRequest = {
    rules: rules.map((r) => ({
      id: r.wallet,
      condition: {
        type: "wallet-sells-supply-share",
        wallet: r.wallet,
        minPercent: r.percent,
      },
    })),
    observations: {
      supply,
      trades: trades
        .filter(
          (t) =>
            t.timestampUnix >=
              Math.max(start, since.get(t.wallet) ?? Infinity) &&
            t.timestampUnix <= now,
        )
        .map((t) => ({
          id: t.id,
          wallet: t.wallet,
          side: t.side,
          amountBase: t.tokenAmount,
          tSeconds: t.timestampUnix - start,
        })),
    },
  };
  return (await post<WatchRulesResponse>("watch-rules", body, signal)).results;
}
export function balance(s: LiveTokenSnapshot, feed: Feed, wallet: string) {
  if (s.holders.some((h) => h.owner === wallet && h.isPoolInventory)) return;
  const reported = feed.wallets[wallet]?.balance;
  if (typeof reported === "string" && /^\d+(\.\d+)?$/.test(reported))
    return reported;
  if (s.creator?.wallet === wallet && s.creator.holdingStatus === "zero")
    return "0";
  return (
    s.holders.find((h) => h.owner === wallet)?.amount ??
    (s.creator?.wallet === wallet ? s.creator.holdingAmount : undefined)
  );
}
