/**
 * Launch-plan types.
 *
 * Transparent disclosed-plan rehearsal on the Drydock DBC engine.
 * Fake money. Seeded simulated crowd flow. Creator trades stay labeled.
 */

import type {
  Candle,
  ChartPoint,
  DecimalAmount,
  Fill,
  HolderGroup,
  LaunchConfig,
  PoolState,
  ScenarioStep,
  TradeSide,
} from "@/lib/drydock/contract";

export type FlowShape =
  | "healthy-buy-wave"
  | "slow-grind"
  | "near-instant-bond"
  | "spike-and-fade"
  | "second-leg"
  | "dead-launch"
  | "early-wallets-trim"
  | "custom";

export interface CustomFlowShape {
  /** 0–1. Maps onto roughly 100–300 crowd fills. */
  intensity: number;
  /** Crowd buy probability before the inventory check, 0–1. */
  buyProbability: number;
  /** Scenario horizon in seconds. */
  durationSeconds: number;
}

export interface FlowConfig {
  shape: FlowShape;
  /** Unsigned 32-bit seed. Same seed + shape + plan + launch = same path. */
  seed: number;
  horizonSeconds?: number;
  custom?: CustomFlowShape;
  /** Labeled background wallets. MVP default is a small named set. */
  maxBackgroundWallets?: number;
}

/**
 * Optional labeled overlays on top of a flow shape.
 * Same seed + shape + scenario + plan + launch = same path.
 * Omitted fields leave the existing shape tape unchanged.
 */
export interface ScenarioInputs {
  /** Disclosed creator buy at launch, in quote. */
  creatorInitialBuy?: DecimalAmount;
  /** Early labeled sniper wallets. `true` uses the default count. */
  snipers?: boolean | number;
  /** Early labeled clippers that buy, then sell part of those bags. */
  clippers?: boolean | number;
  /** Alias of `clippers`. */
  earlySellers?: boolean | number;
  /** Labeled sell cluster after the climb, including after bond. */
  bondDip?: boolean | number;
  /** Disclosed creator time-sliced sells. */
  timeSlicedSells?:
    | boolean
    | number
    | { count?: number; intervalSeconds?: number; bagShareBps?: number };
  /** Extra labeled buy-wave fills. `true` uses the default count. */
  buyWave?: boolean | number;
}

export type PlanTrigger =
  | { type: "launch" }
  | { type: "elapsed-seconds"; seconds: number }
  | { type: "market-cap-at-or-above"; marketCapQuote: DecimalAmount }
  | { type: "market-cap-at-or-below"; marketCapQuote: DecimalAmount }
  | { type: "at-bond" };

export type PlanSize =
  | { kind: "quote"; amount: DecimalAmount }
  | { kind: "base"; amount: DecimalAmount }
  | { kind: "bag-share-bps"; bps: number };

export interface PlanSlice {
  count: number;
  intervalSeconds: number;
}

export interface PlanRung {
  id: string;
  label: string;
  side: TradeSide;
  trigger: PlanTrigger;
  size: PlanSize;
  slice?: PlanSlice;
}

export interface LaunchPlan {
  id?: string;
  name: string;
  summary: string;
  rungs: PlanRung[];
}

export type FillActor = "creator" | "crowd";

export interface BackgroundIntent {
  id: string;
  tSeconds: number;
  actorGroupId: string;
  side: TradeSide;
  amountQuote?: DecimalAmount;
  amountBase?: DecimalAmount;
  source: "generated";
}

export interface TaggedFill extends Fill {
  actor: FillActor;
  tSeconds: number;
  tUnix: number;
  source: "plan" | "generated";
  rungId?: string;
  sliceIndex?: number;
}

export interface UntriggeredRung {
  rungId: string;
  label: string;
  reason: string;
  sliceIndex?: number;
}

export interface SkippedIntent {
  id: string;
  reason: string;
}

export interface OrdinaryBuyerImpact {
  buyQuote: DecimalAmount;
  tokensBoughtAtOpen: DecimalAmount;
  quoteIfSoldAtEnd: DecimalAmount;
  pnlQuote: DecimalAmount;
  sellImpactBps: number;
  freshBuyImpactBps: number;
}

export interface CreatorLedger {
  costQuote: DecimalAmount;
  proceedsQuote: DecimalAmount;
  remainingBag: DecimalAmount;
  remainingShareBps: number;
}

export interface QuoteSplit {
  creatorQuoteIn: DecimalAmount;
  crowdQuoteIn: DecimalAmount;
  creatorQuoteOut: DecimalAmount;
  crowdQuoteOut: DecimalAmount;
}

export interface LaunchPlanRequest {
  launch: LaunchConfig;
  holderGroups?: HolderGroup[];
  flow?: Partial<FlowConfig> & { shape?: FlowShape };
  scenario?: ScenarioInputs;
  plan?: LaunchPlan;
  ordinaryBuyQuote?: DecimalAmount;
  candleIntervalSeconds?: number;
  clockStartUnix?: number;
}

export interface LaunchPlanResult {
  disclaimer: string;
  fakeMoney: true;
  seed: number;
  shape: FlowShape;
  scenario: ScenarioInputs;
  planHash: string;
  planName: string;
  candles: Candle[];
  chart: ChartPoint[];
  fills: TaggedFill[];
  creator: CreatorLedger;
  quotes: QuoteSplit;
  timeToBondSeconds: number | null;
  bonded: boolean;
  ordinaryBuyer: OrdinaryBuyerImpact;
  untriggeredRungs: UntriggeredRung[];
  skippedBackground: SkippedIntent[];
  compiledSteps: ScenarioStep[];
  backgroundTape: BackgroundIntent[];
  poolAfter: PoolState;
  holderGroupsAfter: HolderGroup[];
}

export const DEFAULT_FLOW_SHAPE: FlowShape = "healthy-buy-wave";
export const DEFAULT_SEED = 42;
export const CREATOR_GROUP_ID = "dev-bag";
export const BACKGROUND_GROUP_PREFIX = "background";
export const ORDINARY_BUYER_GROUP_ID = "ordinary-buyer";
