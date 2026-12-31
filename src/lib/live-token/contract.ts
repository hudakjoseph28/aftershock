/**
 * Drydock frontend contract.
 *
 * Off-chain Meteora DBC what-if simulator. Fake money only.
 * No wallet, no transactions, no treasury, no devnet.
 * Mainnet reads exist only to load a live token by contract address.
 *
 * Amounts are decimal strings in UI units unless a field name says otherwise.
 * Prices are quote-per-base UI units (SOL per token when the quote mint is SOL).
 *
 * The mock engine sets `quoteKind: "mock"` on every quote and result.
 * A later engine may set `quoteKind: "dbc"` after real DBC math lands.
 *
 * Deadline scope: 31 December 2026 23:59 UTC.
 */

export const DRYDOCK_CONTRACT_VERSION = "1.2.0";

export type QuoteKind =
  | "mock"
  | "dbc"
  | "live"
  | "damm-v2"
  | "aggregator"
  | "constant-product";

export type QuoteMethod = "dbc" | "damm-v2" | "aggregator" | "constant-product";

export type InputKind =
  | "mint"
  | "pair"
  | "dbc-pool"
  | "dbc-config"
  | "damm-v2-pool"
  | "pumpfun-curve";

export type SimulationMode = "design" | "live";

export type TradeSide = "buy" | "sell";

export type QuoteAsset = "SOL" | "USDC";

export type TokenProgram = "spl-token" | "token-2022";

export type CollectFeeMode = "quote" | "output";

export type FeeSchedulerMode = "fixed" | "linear" | "exponential";

export type HolderGroupKind =
  | "dev-bag"
  | "curve-vault"
  | "sniper"
  | "bundle"
  | "top-holders"
  | "retail"
  | "custom";

export type ChartSource = "simulated" | "live";

export type EngineErrorCode =
  | "invalid-request"
  | "unknown-preset"
  | "unknown-mint"
  | "unknown-address"
  | "no-pool"
  | "quote-failure"
  | "holders-unavailable"
  | "rate-limited"
  | "not-dbc"
  | "unsupported-trigger"
  | "step-limit"
  | "insufficient-balance"
  | "curve-complete";

/** Q64.64 square-root price, stored as a decimal integer string. */
export type SqrtPriceX64 = string;

/** UI decimal amount, for example `"0.01"` SOL or `"137919010.12"` tokens. */
export type DecimalAmount = string;

export interface EngineError {
  code: EngineErrorCode;
  message: string;
  field?: string;
  retryAfterMs?: number;
}

export interface EngineMeta {
  contractVersion: string;
  quoteKind: QuoteKind;
  /** Always present. Mock engines must say the quotes are simplified. */
  disclaimer: string;
  fakeMoney: true;
  wallet: false;
  transactions: false;
  /** Keyless SOL/USD, when the quote source answered. */
  solUsd?: string;
}

export interface FeeSchedule {
  mode: FeeSchedulerMode;
  /** Bonding-curve base fee at open, in bps. DBC range 25–9900. */
  startingFeeBps: number;
  /** Bonding-curve base fee after the schedule finishes, in bps. */
  endingFeeBps: number;
  /** Wall-clock length of the scheduler, in seconds. 0 when mode is `fixed`. */
  durationSeconds: number;
  periodFrequencySeconds: number;
  numberOfPeriods: number;
  /**
   * Reduction per period. Linear: fee drop in bps. Exponential: percent of
   * the current fee, in bps of 10_000. 0 when mode is `fixed`.
   */
  reductionFactor: number;
  dynamicFeeEnabled: boolean;
}

export interface CurveSegment {
  /** Upper sqrt-price boundary of this constant-product segment. */
  sqrtPrice: SqrtPriceX64;
  liquidity: string;
}

export interface LaunchConfig {
  id?: string;
  name: string;
  ticker: string;
  imageUrl?: string;
  quoteAsset: QuoteAsset;
  quoteMint: string;
  tokenProgram: TokenProgram;
  baseDecimals: number;
  quoteDecimals: number;
  totalSupply: DecimalAmount;
  leftover: DecimalAmount;
  /** Share of supply reserved for the DAMM v2 pool at migration, 0–100. */
  percentageSupplyOnMigration: number;
  sqrtStartPrice: SqrtPriceX64;
  curve: CurveSegment[];
  /** Quote atoms that complete the curve, as a decimal integer string. */
  migrationQuoteThreshold: string;
  feeSchedule: FeeSchedule;
  collectFeeMode: CollectFeeMode;
  creatorTradingFeePercentage: number;
  partnerTradingFeePercentage: number;
  activation: "timestamp" | "slot";
  migrationTarget: "damm-v2";
  /** Post-graduation DAMM pool fee. Distinct from the bonding-curve fee. */
  dammFeeBps: number;
}

export interface Preset {
  id: string;
  name: string;
  summary: string;
  role: "rehearsal" | "compare";
  config: LaunchConfig;
}

export interface HolderWallet {
  owner: string;
  tokenAccount?: string;
  amount: DecimalAmount;
}

export interface HolderGroup {
  id: string;
  kind: HolderGroupKind;
  /** Display label. The creator inventory group uses `"Dev bag"`. */
  label: string;
  tokenAmount: DecimalAmount;
  /** Share of total supply, in bps. 10_000 = 100%. */
  supplyShareBps: number;
  walletCount: number;
  wallets?: HolderWallet[];
  /** True for the curve vault, pool authority, and other pool inventory. */
  isPoolInventory: boolean;
}

export type ScenarioTrigger =
  | { type: "immediate" }
  | { type: "after-step"; stepId: string }
  | { type: "price-at-or-below"; price: DecimalAmount }
  | { type: "price-at-or-above"; price: DecimalAmount }
  | { type: "market-cap-at-or-below"; marketCapQuote: DecimalAmount }
  | { type: "market-cap-at-or-above"; marketCapQuote: DecimalAmount }
  | { type: "elapsed-seconds"; seconds: number }
  | { type: "supply-share-sold"; groupId: string; shareBps: number };

export type ScenarioAction =
  | {
      type: "trade";
      actorGroupId: string;
      side: TradeSide;
      amountQuote?: DecimalAmount;
      amountBase?: DecimalAmount;
      /** Sell this share of the actor group's current bag, in bps. */
      supplyShareBps?: number;
    }
  | {
      type: "off-chart-sale";
      sellerGroupId: string;
      buyerGroupId: string;
      tokenAmount: DecimalAmount;
      quoteAmount: DecimalAmount;
    }
  | { type: "wait"; seconds: number };

export interface ScenarioStep {
  id: string;
  label: string;
  trigger: ScenarioTrigger;
  action: ScenarioAction;
}

export interface Scenario {
  id?: string;
  mode: SimulationMode;
  /** Required in `design` mode. */
  launch?: LaunchConfig;
  /** Required in `live` mode. Base mint or DBC pool address. */
  liveAddress?: string;
  holderGroups: HolderGroup[];
  steps: ScenarioStep[];
  /** Unix seconds. Mock uses a fixed clock when omitted. */
  clockStartUnix?: number;
  /**
   * Optional assumed background flow between sells. This is a labeled
   * assumption, not observed trading.
   */
  backgroundFlow?: BackgroundFlowAssumption;
}

export interface BackgroundFlowAssumption {
  /** Required display label. Defaults to "Assumed background flow". */
  label?: string;
  /** Quote spent by the assumed background buyer between sells. */
  buyQuote?: DecimalAmount;
  /** Base sold by other holders between sells. */
  sellBase?: DecimalAmount;
}

export interface ChartPoint {
  t: number;
  price: DecimalAmount;
  marketCapQuote: DecimalAmount;
  quoteReserve: DecimalAmount;
  baseSold: DecimalAmount;
  source: ChartSource;
}

export interface Candle {
  t: number;
  open: DecimalAmount;
  high: DecimalAmount;
  low: DecimalAmount;
  close: DecimalAmount;
  volumeQuote: DecimalAmount;
}

export interface PriceImpact {
  priceBefore: DecimalAmount;
  priceAfter: DecimalAmount;
  /** Signed bps. Negative means the trade lowered the price. */
  impactBps: number;
  quoteDelta: DecimalAmount;
  baseDelta: DecimalAmount;
}

export interface Fill {
  stepId: string;
  actorGroupId: string;
  side: TradeSide | "off-chart";
  amountIn: DecimalAmount;
  amountOut: DecimalAmount;
  feeQuote: DecimalAmount;
  feeBps: number;
  priceBefore: DecimalAmount;
  priceAfter: DecimalAmount;
  priceImpact: PriceImpact;
  quoteKind: QuoteKind;
  note?: string;
}

export interface PrimaryPool {
  poolAddress: string;
  dex: string;
  quoteMint: string;
  quoteSymbol?: string;
}

export interface PoolState {
  poolAddress: string;
  configAddress: string;
  baseMint: string;
  quoteMint: string;
  sqrtPrice: SqrtPriceX64;
  price: DecimalAmount;
  quoteReserve: DecimalAmount;
  baseReserve: DecimalAmount;
  migrationQuoteThreshold: DecimalAmount;
  /** 0–10_000. 10_000 means the curve is complete. */
  curveProgressBps: number;
  migrated: boolean;
  dammV2PoolAddress?: string;
}

export type ExclusionKind =
  | "pool-vault"
  | "lp-vault"
  | "burn"
  | "incinerator"
  | "cex-hot-wallet"
  | "streamflow-lock"
  | "jupiter-lock"
  | "meteora-lock"
  | "pumpfun-bonding-curve"
  | "program-owned"
  | "locker"
  | "vesting"
  | "damm-vault"
  | "curve-vault";

export interface ExcludedHolder {
  wallet: string;
  owner: string;
  amount: DecimalAmount;
  supplyShareBps: number;
  label: string;
  exclusionKind: ExclusionKind;
  reason: string;
  excludedFromSellImpact: true;
}

export interface LiveHolder {
  owner: string;
  /** Same address as `owner`. Added so v7 clients can read `wallet`. */
  wallet?: string;
  tokenAccount?: string;
  amount: DecimalAmount;
  supplyShareBps: number;
  label?: string;
  isPoolInventory: boolean;
  exclusionKind?: ExclusionKind | null;
  excludedFromSellImpact?: boolean;
  exclusionReason?: string;
  costBasis?: {
    status: "estimated" | "unknown";
    quotePerToken: string | null;
    quoteAsset: string;
    method: "average-observed-buys" | null;
  };
  unrealizedPnlMultiple?: number | null;
  sellHistory?: {
    status: "ok" | "unknown";
    hasSold: boolean | null;
    soldShareBps: number | null;
    soldAmount: string | null;
    sellCount: number | null;
  };
  fundingSource?: {
    status: "known" | "unknown";
    address: string | null;
    kind:
      | "creator"
      | "top-holder"
      | "cex"
      | "mixer"
      | "fresh-hop"
      | "other"
      | "unknown";
    label: string | null;
  };
  linkedClusters?: Array<{
    id: string;
    kind: "shared-funder" | "same-block-buys" | "bundle";
    wallets: string[];
    evidence: string[];
  }>;
  sellLikelihood?: number | null;
  sellLikelihoodReasons?: string[];
}

export interface LiveTokenSnapshot {
  address: string;
  inputAddress?: string;
  inputKind?: InputKind;
  mint: string;
  name?: string;
  symbol?: string;
  decimals: number;
  supply: DecimalAmount;
  fetchedAtUnix: number;
  quoteMethod?: QuoteMethod;
  marketCapQuote?: DecimalAmount;
  primaryPool?: PrimaryPool;
  pool: PoolState;
  candles: Candle[];
  holders: LiveHolder[];
  holderGroups: HolderGroup[];
  /** Wallets left out of sell-impact totals. Absent on older snapshots. */
  excluded?: ExcludedHolder[];
  /** `mock` until the engine reads mainnet. */
  source: "mock" | "mainnet";
  quoteKind: QuoteKind;
  imageUrl?: string;
  totalHolders?: number;
  candleIntervalSeconds?: number;
  solUsd?: string;
  quoteUsd?: string;
  marketCapUsd?: string;
  /** Resolved launch creator. `known` with amount 0 is not the same as unknown. */
  creator?: LiveCreator;
  /** Evidence-based suspected bundles. Empty when no evidence was found. */
  suspectedBundles?: SuspectedBundle[];
}

export interface LiveCreator {
  status: "known" | "unknown";
  wallet?: string;
  source: "bags-api" | "dbc-pool" | "fee-claimer" | "creation-first-buyer" | "unknown";
  poolCreator?: string;
  feeClaimer?: string;
  /** Current holding of the resolved creator. Omitted when the holding is unknown. */
  holdingAmount?: DecimalAmount;
  /**
   * `zero` means the creator is known and holds 0.
   * `unknown` means the creator or the holding could not be read.
   */
  holdingStatus: "held" | "zero" | "unknown";
  evidence: string[];
}

export interface SuspectedBundle {
  label: "Suspected bundle";
  source: "rugcheck-insider-graph" | "same-slot-early-buyers";
  walletCount: number;
  wallets: HolderWallet[];
  evidence: string[];
}

export interface SimulationResult {
  engine: EngineMeta;
  mode: SimulationMode;
  chart: ChartPoint[];
  fills: Fill[];
  holderGroupsAfter: HolderGroup[];
  poolAfter: PoolState;
  skippedSteps: Array<{ stepId: string; reason: string }>;
  /** Present when a labeled background-flow assumption was applied. */
  backgroundFlow?: {
    label: string;
    assumption: true;
    appliedFills: number;
  };
}

export interface ExitPathSummary {
  path: "chart-dump" | "off-chart-then-later-sell";
  label: string;
  chart: ChartPoint[];
  fills: Fill[];
  priceAfterFirstEvent: DecimalAmount;
  priceAfterLaterSell: DecimalAmount;
  impactAfterFirstEventBps: number;
  impactAfterLaterSellBps: number;
}

/* ---------- request / response ---------- */

export interface GetEngineInfoRequest {
  unused?: never;
}

export interface EngineCapabilities {
  anySolanaMintOrPair: boolean;
  heliusConfigured: boolean;
  corsChromeExtension: boolean;
  corsHostedSite?: boolean;
  whatIfModes?: Array<"instant" | "twap" | "partial">;
  nonSellerExclusions?: boolean;
  sellLikelihood?: boolean;
  safeSize?: boolean;
  sellAlertStream?: boolean;
  health?: boolean;
  rateLimit?: boolean;
  configEnvOnly?: boolean;
}

export interface GetEngineInfoResponse {
  engine: EngineMeta;
  capabilities?: EngineCapabilities;
}

export interface ListPresetsRequest {
  role?: Preset["role"];
}

export interface ListPresetsResponse {
  engine: EngineMeta;
  presets: Preset[];
}

export interface QuoteTradeRequest {
  mode: SimulationMode;
  launch?: LaunchConfig;
  liveAddress?: string;
  side: TradeSide;
  amountQuote?: DecimalAmount;
  amountBase?: DecimalAmount;
  /** Seconds since pool open. Used to pick the scheduled fee. */
  elapsedSeconds?: number;
  holderGroups?: HolderGroup[];
  /** Scenario steps already applied. Replayed on a fresh session for this request. */
  steps?: ScenarioStep[];
}

export interface QuoteTradeResponse {
  engine: EngineMeta;
  mint?: string;
  inputKind?: InputKind;
  quoteMethod?: QuoteMethod;
  side: TradeSide;
  amountIn: DecimalAmount;
  amountOut: DecimalAmount;
  amountOutAsset?: string;
  feeQuote: DecimalAmount;
  feeBps: number;
  priceImpact: PriceImpact;
  poolAfter: PoolState;
  /** Present when a buy filled the curve and continued, or could not spend the rest. */
  note?: string;
}

export interface RunScenarioRequest {
  scenario: Scenario;
}

export interface RunScenarioResponse {
  engine: EngineMeta;
  quoteMethod?: QuoteMethod;
  result: SimulationResult;
}

export interface LoadLiveTokenRequest {
  /** Pasted mint, DBC pool, or DBC config address. */
  address: string;
  candleIntervalSeconds?: number;
  candleLimit?: number;
}

export interface LoadLiveTokenResponse {
  engine: EngineMeta;
  snapshot: LiveTokenSnapshot;
}

export interface PollLiveTokenRequest {
  address: string;
  /** Opaque cursor from the previous poll. Omit on the first poll. */
  cursor?: string;
  candleIntervalSeconds?: number;
  candleLimit?: number;
}

export interface PollLiveTokenResponse {
  engine: EngineMeta;
  snapshot: LiveTokenSnapshot;
  cursor: string;
  /** True when the mock advanced the sample tape. */
  changed: boolean;
}

export interface SubscribeLiveTokenRequest {
  address: string;
  intervalMs?: number;
}

export interface LiveTokenSubscription {
  unsubscribe: () => void;
}

export interface ImpactPreviewRequest {
  mode: SimulationMode;
  launch?: LaunchConfig;
  liveAddress?: string;
  holderGroups: HolderGroup[];
  /** Defaults to the `dev-bag` group when omitted. */
  sellerGroupId?: string;
  /** Defaults to `[100, 300, 500, 1000]` (1/3/5/10% of supply). */
  supplyShareBpsList?: number[];
  /** Scenario steps already applied. Replayed on a fresh session for this request. */
  steps?: ScenarioStep[];
}

export interface ImpactPreviewRow {
  supplyShareBps: number;
  tokenAmount: DecimalAmount;
  quoteOut: DecimalAmount;
  feeQuote: DecimalAmount;
  priceImpact: PriceImpact;
}

export interface ImpactPreviewResponse {
  engine: EngineMeta;
  sellerGroupId: string;
  quoteMethod?: QuoteMethod;
  rows: ImpactPreviewRow[];
}

export interface CompareExitPathsRequest {
  mode: SimulationMode;
  launch?: LaunchConfig;
  liveAddress?: string;
  holderGroups: HolderGroup[];
  sellerGroupId: string;
  buyerGroupId: string;
  tokenAmount: DecimalAmount;
  /** Quote paid in the off-chart sale. Ignored on the chart-dump path. */
  offChartQuoteAmount: DecimalAmount;
  /** Seconds after the off-chart sale before those buyers sell on the curve. */
  laterSellDelaySeconds: number;
  /** Scenario steps already applied. Replayed on a fresh session for this request. */
  steps?: ScenarioStep[];
}

export interface CompareExitPathsResponse {
  engine: EngineMeta;
  quoteMethod?: QuoteMethod;
  chartDump: ExitPathSummary;
  offChartThenLaterSell: ExitPathSummary;
}

export type DrydockResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: EngineError };

/**
 * In-process module surface. The frontend may import these functions
 * directly. HTTP endpoints in API.md use the same request and response shapes.
 */
export interface DrydockEngine {
  getEngineInfo(
    req?: GetEngineInfoRequest,
  ): Promise<DrydockResult<GetEngineInfoResponse>>;
  listPresets(
    req?: ListPresetsRequest,
  ): Promise<DrydockResult<ListPresetsResponse>>;
  quoteTrade(req: QuoteTradeRequest): Promise<DrydockResult<QuoteTradeResponse>>;
  runScenario(
    req: RunScenarioRequest,
  ): Promise<DrydockResult<RunScenarioResponse>>;
  loadLiveToken(
    req: LoadLiveTokenRequest,
  ): Promise<DrydockResult<LoadLiveTokenResponse>>;
  pollLiveToken(
    req: PollLiveTokenRequest,
  ): Promise<DrydockResult<PollLiveTokenResponse>>;
  subscribeLiveToken(
    req: SubscribeLiveTokenRequest,
    onSnapshot: (snapshot: LiveTokenSnapshot) => void,
  ): Promise<DrydockResult<LiveTokenSubscription>>;
  impactPreview(
    req: ImpactPreviewRequest,
  ): Promise<DrydockResult<ImpactPreviewResponse>>;
  compareExitPaths(
    req: CompareExitPathsRequest,
  ): Promise<DrydockResult<CompareExitPathsResponse>>;
}
