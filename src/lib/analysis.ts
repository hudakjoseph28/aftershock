import type {
  LiveTokenSnapshot as Snapshot,
  HolderGroup,
} from "./engine/contract";
import { getDrydockEngine } from "./engine/adapter";
import { compact } from "./chartData";
import { sol, usdc } from "./model";
import { balance, type Feed } from "./watchAdapter";

export type { Snapshot };
export function valid(key: string) {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) return false;
  let value = BigInt(0);
  for (const char of key)
    value = value * BigInt(58) + BigInt(alphabet.indexOf(char));
  return (
    (key.match(/^1*/)?.[0].length ?? 0) +
      (value ? Math.ceil(value.toString(2).length / 8) : 0) ===
    32
  );
}
export const short = (key: string) => key.slice(0, 5) + "…" + key.slice(-4);
export const percent = (n: number) =>
  n > 0 && n < 0.01 ? "<0.01%" : Number(n.toFixed(2)) + "%";
export const unit = (s: Snapshot) =>
  s.pool.quoteMint === sol
    ? "SOL"
    : s.pool.quoteMint === usdc
      ? "USDC"
      : "quote";
export const fx = (s: Snapshot) => Number(s.quoteUsd) || 1;
export const cash = (s: Snapshot, q: number) =>
  s.quoteUsd ? "$" + compact(q * fx(s)) : compact(q) + " " + unit(s);
export function dev(s: Snapshot) {
  const c = s.creator;
  return c?.holdingStatus === "zero"
    ? "0% · Dev holds none"
    : c?.holdingStatus === "held" && c.holdingAmount
      ? percent((100 * +c.holdingAmount) / +s.supply)
      : "Unknown";
}
export function groups(s: Snapshot, feed: Feed, watch: string[]) {
  const list: HolderGroup[] = [];
  function add(
    id: string,
    label: string,
    amount: string | undefined,
    count = 1,
  ) {
    if (!amount || !(+amount > 0)) return;
    list.push({
      id,
      label,
      tokenAmount: amount,
      kind: "custom",
      walletCount: count,
      isPoolInventory: false,
      supplyShareBps: Math.round((+amount / +s.supply) * 10000),
    });
  }
  for (const address of watch)
    add(address, short(address), balance(s, feed, address));
  const top = s.holderGroups.find(
    (g) => g.kind === "top-holders" && !g.isPoolInventory,
  );
  if (top) list.push({ ...top, label: "Top 10" });
  s.suspectedBundles?.forEach((b, i) => {
    const scale = BigInt(10) ** BigInt(s.decimals);
    const atoms = b.wallets.reduce((sum, { amount }) => {
      const [whole, part = ""] = amount.split(".");
      return (
        sum +
        BigInt(whole) * scale +
        BigInt(part.padEnd(s.decimals, "0").slice(0, s.decimals) || 0)
      );
    }, BigInt(0));
    add(
      "bundle-" + i,
      "Suspected bundle " + (i + 1),
      String(atoms / scale) +
        (s.decimals
          ? "." + String(atoms % scale).padStart(s.decimals, "0")
          : ""),
      b.walletCount,
    );
  });
  return list;
}
export type Move = { before: number; after: number; text: string };
export async function project(
  s: Snapshot,
  g: HolderGroup,
  p: number,
): Promise<Move> {
  const response = await getDrydockEngine().runScenario({
    scenario: {
      mode: "live",
      liveAddress: s.address,
      clockStartUnix: s.fetchedAtUnix,
      holderGroups: [g],
      steps: [
        {
          id: "sale",
          label: "What if",
          trigger: { type: "immediate" },
          action: {
            type: "trade",
            actorGroupId: g.id,
            side: "sell",
            supplyShareBps: Math.round(p * 100),
          },
        },
      ],
    },
  });
  if (!response.ok || !response.value.result.fills.length)
    throw Error(
      "No fill for this amount. Refresh the token or try a smaller sale.",
    );
  const fill = response.value.result.fills[0],
    before = +fill.priceBefore * +s.supply,
    after = +fill.priceAfter * +s.supply;
  return {
    before,
    after,
    text:
      "If " +
      g.label +
      " sells " +
      percent((+fill.amountIn / +s.supply) * 100) +
      " of supply, market cap moves from " +
      cash(s, before) +
      " to " +
      cash(s, after) +
      " (" +
      ((after / before - 1) * 100).toFixed(2) +
      "%).",
  };
}
