import type { HistoryItem, HistoryStatus, TransactionKind } from "@/lib/contract";

export type InspectorStatus =
  | "confirming"
  | "confirmed"
  | "failed"
  | "indexing"
  | "expired";

export type LabelContext = {
  you?: string | null;
  alex?: string | null;
  sam?: string | null;
  classmate?: string | null;
  faucet?: string | null;
  mint?: string | null;
  pool?: string | null;
  baseVault?: string | null;
  quoteVault?: string | null;
  ticker?: string | null;
  kind?: TransactionKind | null;
};

export type InspectorActor = {
  label: string;
  address: string;
  role: string;
};

export type BalanceChange = {
  label: string;
  address: string;
  asset: string;
  assetLabel: string;
  decimals: number;
  before: string;
  after: string;
  delta: string;
  beforeDisplay: string;
  afterDisplay: string;
  deltaDisplay: string;
};

export type DiagramArrow = {
  fromLabel: string;
  toLabel: string;
  asset: string;
  amount: string;
  amountDisplay: string;
};

export type InspectorStep = {
  title: string;
  programLabel: string;
  programId: string;
  children: InspectorStep[];
};

export type CostItem = {
  label: string;
  lamports: string;
  display: string;
};

export type InspectorCosts = {
  networkFeeLamports: string;
  buyLamports?: string;
  sellLamports?: string;
  accountDepositLamports: string;
  items: CostItem[];
};

export type InspectorLinkAccount = {
  label: string;
  address: string;
  explorer: string;
  solscan: string;
};

export type InspectorLinks = {
  explorerTx: string;
  solscanTx: string;
  accounts: InspectorLinkAccount[];
};

export type InspectorAdvanced = {
  signers: string[];
  feePayer: string;
  recentBlockhash: string;
  programIds: string[];
  logs: string[];
  computeUnitsConsumed: number | null;
  raw: unknown;
};

export type InspectorPayload = {
  kind: TransactionKind | "unknown";
  title: string;
  status: InspectorStatus;
  signature: string;
  slot: number | null;
  blockTime: number | null;
  summary: string[];
  actors: InspectorActor[];
  balanceChanges: BalanceChange[];
  diagram: DiagramArrow[];
  steps: InspectorStep[];
  costs: InspectorCosts;
  advanced: InspectorAdvanced;
  links: InspectorLinks;
  error: string | null;
};

export type HistoryListItem = HistoryItem & {
  title: string;
  shortSignature: string;
};

export type HistoryListResponse = {
  items: HistoryListItem[];
  cluster: "devnet";
};

export type StoredHistoryInput = {
  id?: string;
  wallet: string;
  kind: TransactionKind;
  coinId?: string | null;
  mint?: string | null;
  signature: string;
  status: HistoryStatus;
  messageHash?: string | null;
  blockhash?: string | null;
  lastValidBlockHeight?: number | null;
  expectedDetails?: unknown;
};
