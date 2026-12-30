import type {
  HolderGroup,
  LaunchConfig,
  LiveTokenSnapshot,
  Scenario,
  ScenarioStep,
  SimulationResult,
} from "./engine/contract";
import { initial, group, buy, step, dec, model } from "./model";

export const patterns = [
  "All at once",
  "Slices over time",
  "Half now, rest later",
  "Custom",
];
export const launches = [
  "Healthy buy wave",
  "Early wallets trim (25%)",
  "Early wallets exit (all at once)",
  "Dev sells in slices",
  "Compare dump vs slices",
];
export const colors = ["#f4f1ea", "#ad94ff", "#ffad58"];
export const threshold = (c: LaunchConfig) =>
  +c.migrationQuoteThreshold / 10 ** c.quoteDecimals;
export function defaults(c: LaunchConfig) {
  return {
    ...initial(c),
    dev: c.quoteAsset === "USDC" ? "300" : threshold(c) < 1 ? "0.005" : "2",
    early: 30,
    launch: 1,
    seller: "",
    wallets: [] as string[],
    patterns: [0, 1, 2],
    share: 100,
    size: 2,
    stop: -20,
    take: 50,
    position: false,
    dipBuy: 0,
    rehearsal: undefined as import("./rehearsal").Draft | undefined,
  };
}
export type Settings = ReturnType<typeof defaults>;
export type Edit = (change: Partial<Settings>) => void;
export type Run = { name: string; scenario: Scenario };
export type Path = { name: string; result: SimulationResult };

export function devHolding(snap: LiveTokenSnapshot): number | undefined {
  const c = snap.creator;
  if (!c) {
    const dev = snap.holderGroups.find(
      (g) => g.kind === "dev-bag" && !g.isPoolInventory && +g.tokenAmount > 0,
    );
    return dev ? (100 * +dev.tokenAmount) / +snap.supply : undefined;
  }
  if (c.holdingStatus === "zero") return 0;
  if (c.holdingStatus === "held" && c.holdingAmount !== undefined)
    return (100 * +c.holdingAmount) / +snap.supply;
  return undefined;
}

export function dipBuyAmount(s: Settings, snap: LiveTokenSnapshot) {
  const percent = Number(s.dipBuy ?? 0);
  const reserve = Number(snap.pool?.quoteReserve ?? 0);
  if (!Number.isFinite(percent) || percent <= 0 || reserve <= 0) return "0";
  return dec((reserve * percent) / 100, 6);
}

export function sellers(s: Settings, snap: LiveTokenSnapshot) {
  const detected = snap.suspectedBundles ?? [];
  let groups = snap.holderGroups;
  if (detected.length) {
    // The backend copies only the first suspected bundle into holderGroups.
    const primary = snap.holderGroups.find((g) => g.id === "suspected-bundle");
    const extra: HolderGroup[] = detected.slice(primary ? 1 : 0).map((d, i) => {
      const index = i + (primary ? 1 : 0);
      const amount = d.wallets.reduce((n, w) => n + +w.amount, 0);
      return {
        ...group(
          index === 0 ? "suspected-bundle" : "suspected-bundle-" + (index + 1),
          index === 0 ? "Suspected bundle" : "Suspected bundle " + (index + 1),
          amount,
          "bundle",
          +snap.supply,
        ),
        wallets: d.wallets,
        walletCount: d.walletCount,
      };
    });
    groups = [...groups, ...extra];
  }
  const bundles = groups
    .filter((g) => g.kind === "bundle" && !g.isPoolInventory)
    .map((g) => {
      const index =
        g.id === "suspected-bundle"
          ? 0
          : g.id.startsWith("suspected-bundle-")
            ? Number(g.id.slice("suspected-bundle-".length)) - 1
            : -1;
      return { group: g, data: detected[index] };
    });
  const available = groups.filter(
    (g) => !g.isPoolInventory && g.kind!=="curve-vault" && +g.tokenAmount > 0,
  );
  const dev = available.find((g) => g.kind === "dev-bag"),
    top = available.find((g) => g.kind === "top-holders"),
    bundle = available.find((g) => g.kind === "bundle");
  const holders = snap.holders.filter(
    (h) => !h.isPoolInventory && +h.amount > 0,
  );
  const wallets = holders.filter((h) =>
    s.wallets.includes(h.tokenAccount ?? h.owner),
  );
  // Sum token atoms without rounding up a seller's balance.
  const scale = BigInt(10) ** BigInt(snap.decimals);
  const atoms = wallets.reduce((total, w) => {
    const [n, f = ""] = w.amount.split(".");
    return (
      total +
      BigInt(n) * scale +
      BigInt(f.padEnd(snap.decimals, "0").slice(0, snap.decimals))
    );
  }, BigInt(0));
  const tokenAmount =
    String(atoms / scale) +
    (snap.decimals
      ? "." + String(atoms % scale).padStart(snap.decimals, "0")
      : "");
  const custom: HolderGroup = {
    ...group(
      "selected",
      "Your group",
      +tokenAmount,
      "custom",
      +snap.supply,
    ),
    tokenAmount,
    wallets,
    walletCount: wallets.length,
  };
  const inventory=snap.holderGroups.filter(g=>g.isPoolInventory||g.kind==="curve-vault").reduce((n,g)=>n+ +g.tokenAmount,0)
  const otherAmount=Math.max(0,+snap.supply-inventory-Number(top?.tokenAmount??0)-Number(dev?.tokenAmount??0))
  // Only model residual supply when pool inventory has been identified.
  const other=inventory&&otherAmount?group("remaining","Other holders",otherAmount,"custom",+snap.supply):undefined
  const largest=available.sort((a,b)=>+b.tokenAmount- +a.tokenAmount)[0]
  const fallback=top??largest??custom
  const actor=s.seller===custom.id?custom:(s.seller==="remaining"?other:available.find(g=>g.id===s.seller))??fallback
  const id=actor.id
  return {
    dev,
    top,
    bundle,
    bundles,
    custom,
    holders,
    id,
    actor,inventory,other,otherAmount,largest,
  };
}

function exit(
  actorGroupId: string,
  count: number,
  percent: number,
  delay: number,
  start = 0,
) {
  // Engine percentages apply to the remaining bag at each fill.
  return Array.from({ length: count }, (_, i) =>
    step(
      "exit-" + i,
      "Sell",
      {
        type: "trade",
        side: "sell",
        actorGroupId,
        supplyShareBps: Math.round(
          (10000 * percent) / (100 * count - i * percent),
        ),
      },
      { type: "elapsed-seconds", seconds: start + i * delay },
    ),
  );
}
export function plans(s: Settings, snap?: LiveTokenSnapshot): Run[] {
  if (s.steps.length)
    return [{ name: "Shared scenario", scenario: model(s, snap).scenario }];
  if (snap) {
    const { actor } = sellers(s, snap);
    if (!actor || !+actor.tokenAmount) return [];
    return s.patterns.map((i) => ({
      name: patterns[i],
      scenario: {
        mode: "live",
        liveAddress: s.address,
        clockStartUnix: snap.fetchedAtUnix,
        holderGroups: [actor],
        ...(+dipBuyAmount(s, snap) > 0
          ? {
              backgroundFlow: {
                label: "Assumed dip buyers",
                buyQuote: dipBuyAmount(s, snap),
              },
            }
          : {}),
        steps:
          i === 3
            ? exit(actor.id, s.slices, s.share, s.delay)
            : exit(actor.id, [1, 4, 2][i], 100, i === 2 ? 90 : 30),
      },
    }));
  }
  const budget = threshold(s.config) * 0.38;
  const steps: ScenarioStep[] = [];
  function add(actor: string, value: number, seconds: number) {
    if (value > 0)
      steps.push({
        ...buy("buy-" + seconds, actor, dec(value, s.config.quoteDecimals)),
        trigger: { type: "elapsed-seconds", seconds } as const,
      });
  }
  add("dev-bag", +s.dev, 0);
  add("early", (budget * s.early) / 100, 15);
  [0.16, 0.24, 0.27, 0.33].forEach((ratio, i) =>
    add("retail", budget * (1 - s.early / 100) * ratio, 30 + i * 15),
  );
  return (s.launch === 4 ? [2, 5] : [s.launch]).map((i) => ({
    name: i === 5 ? "Early wallets in slices" : launches[i],
    scenario: {
      mode: "design",
      launch: s.config,
      clockStartUnix: s.clock,
      holderGroups: [
        group("dev-bag", "Dev", 0, "dev-bag"),
        group("early", "Early wallets", 0, "top-holders"),
        group("retail", "Retail", 0, "retail"),
      ],
      steps: [
        ...steps,
        ...(i === 0
          ? []
          : exit(
              i === 3 ? "dev-bag" : "early",
              i === 2 ? 1 : i === 1 ? 2 : 4,
              i === 1 ? 25 : 100,
              30,
              90,
            )),
      ],
    },
  }));
}
export function impact(r: SimulationResult) {
  const start =
    r.fills.find((f) => f.side === "sell")?.priceBefore ?? r.chart[0].price;
  return (+r.poolAfter.price / +start - 1) * 100;
}

export function positionAtFill(
  r: SimulationResult,
  s: Pick<Settings, "stop" | "take" | "size">,
) {
  const spot = +r.chart[0].price;
  const hit = r.fills.findIndex(
    (f) =>
      +f.priceAfter <= spot * (1 + s.stop / 100) ||
      +f.priceAfter >= spot * (1 + s.take / 100),
  );
  const final = s.size * (+r.poolAfter.price / spot);
  const exit = hit < 0 ? final : s.size * (+r.fills[hit].priceAfter / spot);
  return {
    hit,
    final,
    exit,
    profit: exit - s.size,
    trigger:
      hit < 0
        ? undefined
        : +r.fills[hit].priceAfter <= spot
          ? "Stop loss"
          : "Take profit",
  };
}
