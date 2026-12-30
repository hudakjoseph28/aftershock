import type {
  HolderGroup,
  LaunchConfig,
  LiveTokenSnapshot,
  ScenarioStep,
  Scenario,
  ScenarioAction,
  ScenarioTrigger,
} from "./engine/contract";

export const sample = "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS";
export const migratedSample = "J5HCtfNxMMqijXYsRqWnxp9VDR1gKzG1p3qEBZm3BAGS";
export const candleFrames = [
  { id: "1m", seconds: 60 },
  { id: "5m", seconds: 300 },
  { id: "15m", seconds: 900 },
  { id: "1h", seconds: 3600 },
] as const;
export function defaultTradeQuote(config: LaunchConfig, unit?: string) {
  const quoteUnit = unit ?? config.quoteAsset;
  const threshold =
    +config.migrationQuoteThreshold / 10 ** config.quoteDecimals;
  if (config.id === "small-practice" || threshold <= 1) return "0.01";
  if (quoteUnit === "USDC") return String(Math.max(25, Math.round(threshold * 0.01)));
  return String(Math.max(0.5, Math.round(threshold * 0.02 * 10) / 10));
}
export function impactPct(bps: number) {
  return pct(bps / 100);
}
export const sol = "So11111111111111111111111111111111111111112";
export const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const num = (x: string | number, d = 6) =>
  Number(x).toLocaleString("en-US", { maximumFractionDigits: d });
const compactTokens = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});
const smallQuote = new Intl.NumberFormat("en-US", {
  maximumSignificantDigits: 4,
});
export function amount(value: string | number, tokens = false) {
  const n = Number(value);
  if (tokens && Math.abs(n) >= 1000) return compactTokens.format(n);
  return Math.abs(n) < 0.1 ? smallQuote.format(n) : num(n, 2);
}
export const dec = (x: number, d = 12) =>
  x.toFixed(d).replace(/\.?0+$/, "") || "0";
export const price = (x: number | string) => Number(x).toPrecision(5);
export const pct = (x: number) => (x > 0 ? "+" : "") + num(x, 2) + "%";
export const time = (t: number) =>
  new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
export const change = (a: string, b: string) => (+b / +a - 1) * 100;
export type State = {
  page: "home" | "design" | "live";
  config: LaunchConfig;
  address: string;
  dev: string;
  flow: "none" | "quiet" | "mixed" | "continuation";
  steps: ScenarioStep[];
  share: number;
  slices: number;
  delay: number;
  discount: number;
  fixed: string;
  panel: "chain" | "compare" | "config";
  lock: number;
  clock: number;
  hypoTop: number;
};
export function candlesFromFills(
  fills: Array<{ priceAfter: string; amountIn: string; amountOut: string; side: string }>,
  startUnix: number,
  bucketSeconds = 60,
) {
  const buckets = new Map<
    number,
    { t: number; open: number; high: number; low: number; close: number; volumeQuote: number }
  >();
  fills.forEach((fill, index) => {
    const price = Number(fill.priceAfter);
    if (!Number.isFinite(price) || price <= 0) return;
    const t = startUnix + index;
    const bucket = Math.floor(t / bucketSeconds) * bucketSeconds;
    const volume =
      fill.side === "buy" ? Number(fill.amountIn) : Number(fill.amountOut);
    const current = buckets.get(bucket);
    if (!current) {
      buckets.set(bucket, {
        t: bucket,
        open: price,
        high: price,
        low: price,
        close: price,
        volumeQuote: Number.isFinite(volume) ? volume : 0,
      });
      return;
    }
    current.high = Math.max(current.high, price);
    current.low = Math.min(current.low, price);
    current.close = price;
    current.volumeQuote += Number.isFinite(volume) ? volume : 0;
  });
  return [...buckets.values()];
}
export const initial = (config: LaunchConfig): State => ({
  page: "home",
  config,
  address: "",
  dev: "0",
  flow: "none",
  steps: [],
  share: 5,
  slices: 4,
  delay: 30,
  discount: 10,
  fixed: "",
  panel: "chain",
  lock: 100,
  clock: 1798675200,
  hypoTop: 10,
});
export type Patch = (changes: Partial<State>) => void;
export function group(
  id: string,
  label: string,
  amount = 0,
  kind: HolderGroup["kind"] = "custom",
  supply = 1e9,
): HolderGroup {
  return {
    id,
    label,
    kind,
    tokenAmount: dec(amount),
    supplyShareBps: Math.round((amount / supply) * 10000),
    walletCount: 1,
    isPoolInventory: false,
  };
}
export function step(
  id: string,
  label: string,
  action: ScenarioAction,
  trigger: ScenarioTrigger = { type: "immediate" },
): ScenarioStep {
  return { id, label, action, trigger };
}
export const buy = (
  id: string,
  actorGroupId: string,
  amountQuote: string,
  label = "Buy",
) => step(id, label, { type: "trade", actorGroupId, side: "buy", amountQuote });
export const sell = (
  id: string,
  actorGroupId: string,
  amountBase: string,
  label = "Sell",
) => step(id, label, { type: "trade", actorGroupId, side: "sell", amountBase });
export function model(s: State, snap?: LiveTokenSnapshot) {
  const supply = +(snap?.supply ?? s.config.totalSupply);
  const liveHolders = snap?.holderGroups ?? [];
  const holders = snap
    ? (liveHolders.some((g) => !g.isPoolInventory)
        ? liveHolders
        : [
            ...liveHolders,
            group("dev-bag", "Hypothetical dev bag", 0, "dev-bag", supply),
            group(
              "stress",
              "Hypothetical holder",
              supply * (s.hypoTop / 100),
              "custom",
              supply,
            ),
            group(
              "top-holders",
              "Hypothetical top holders",
              supply * (s.hypoTop / 100),
              "top-holders",
              supply,
            ),
          ]
      ).map((g) =>
        g.kind === "bundle" ? { ...g, label: "Suspected bundle" } : g,
      )
    : [
        group("dev-bag", "Dev bag", 0, "dev-bag"),
        group("stress", "Test holder", supply * 0.1, "custom", supply),
        group(
          "top-holders",
          "Top holders",
          supply * 0.1,
          "top-holders",
          supply,
        ),
      ];
  const actors = holders.filter(
    (g) => !g.isPoolInventory && g.kind !== "curve-vault",
  );
  const dev = actors.find((g) => g.kind === "dev-bag");
  const top = actors.find((g) => g.kind === "top-holders");
  const seller = snap
    ? [...actors].sort((a, b) => +b.tokenAmount - +a.tokenAmount)[0]
    : actors[1];
  const unit = snap
    ? snap.pool.quoteMint === sol
      ? "SOL"
      : snap.pool.quoteMint === usdc
        ? "USDC"
        : "quote"
    : s.config.quoteAsset;
  const opening =
    !snap && +s.dev > 0
      ? [buy("dev-open", "dev-bag", s.dev, "Dev first buy")]
      : [];
  const groups = [
    ...holders,
    group("me", "You"),
    group("wave", "Buy wave"),
    group("otc", "Off-chart buyers"),
  ];
  const scenario: Scenario = {
    ...(snap
      ? { mode: "live", liveAddress: s.address }
      : { mode: "design", launch: s.config }),
    clockStartUnix: snap?.fetchedAtUnix ?? s.clock,
    holderGroups: groups,
    steps: [...opening, ...s.steps],
  };
  return {
    startedMigrated: snap?.pool.migrated ?? false,
    scenario,
    unit,
    dev,
    top,
    seller,
    supply,
    opening,
    actors: [...actors, ...groups.slice(-3)],
  };
}
export type Model = ReturnType<typeof model>;
export const tests = [
  ["Dev bag clips", "Sell in four stages"],
  ["Full dev exit", "Test a worst-case sale"],
  ["Buy & exit", "Set a stop or ladder"],
  ["Sliced exit", "Compare exit paths"],
  ["Buy wave", "Early holders sell into demand"],
  ["Top holders", "Worst-case combined exit"],
];
