import type { LiveTokenSnapshot } from "./engine/contract";

export type Trade = {
  id: string;
  wallet: string;
  side: "buy" | "sell";
  unix: number;
  explanation?: string;
  bagPercent?: number;
  volumeQuote?: number;
};
export type Rule = { wallet: string; percent: number; since: number };
export type Feed = {
  connected: boolean;
  trades: Trade[];
  wallets: Record<
    string,
    { balance?: string; pnlQuote?: number; netFlowQuote?: number }
  >;
};
export const waiting: Feed = { connected: false, trades: [], wallets: {} };

// Provisional wire format. Keep all backend-specific mapping here for Run 2.
// A missing feed must never turn a balance difference into a trade.
export async function readWatch(
  mint: string,
  wallets: string[],
  signal: AbortSignal,
): Promise<Feed> {
  if (!wallets.length) return waiting;
  try {
    const res = await fetch(
      "/v1/watch?" +
        new URLSearchParams({ token: mint, watch: wallets.join(",") }),
      { signal, cache: "no-store" },
    );
    if (!res.ok) return waiting;
    const body = await res.json(),
      data = body.value ?? body;
    if (!Array.isArray(data.trades) || data.connected === false) return waiting;
    const trades: Trade[] = data.trades
      .filter(
        (t: Trade) =>
          t &&
          typeof t.id === "string" &&
          wallets.includes(t.wallet) &&
          Number.isFinite(t.unix) &&
          ["buy", "sell"].includes(t.side),
      )
      .map((t: Trade) => ({
        ...t,
        explanation:
          typeof t.explanation === "string" ? t.explanation : undefined,
      }));
    return { connected: true, trades, wallets: data.wallets ?? {} };
  } catch {
    return waiting;
  }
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
export function matches(rule: Rule, t: Trade) {
  return (
    t.side === "sell" &&
    t.wallet === rule.wallet &&
    t.unix >= rule.since &&
    Number.isFinite(t.bagPercent) &&
    t.bagPercent! >= rule.percent
  );
}
