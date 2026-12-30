/**
 * Learn client for the Drydock HTTP contract.
 *
 * Foundation: GET /api/health, GET /api/treasury.
 * Wallet session and SOL balance: `@/lib/wallet/client`.
 * Funding: GET/POST /api/faucet, GET /api/configs.
 * Chain: POST /api/tx/prepare, POST /api/tx/submit, GET /api/tx/[signature],
 *        POST /api/quote, GET /api/coins/[mint], GET /api/metadata/[id].
 * Wallet snapshot: GET /api/wallet.
 * Inspector: GET /api/history, GET /api/history/[signature].
 */

import type {
  Coin,
  HealthStatus,
  HistoryItem,
  PreparedTransaction,
  Quote,
  TreasuryStatus,
} from "@/lib/contract";

export type ApiUnavailable = {
  ok: false;
  unavailable: true;
  owner: string;
  path: string;
  status: number;
};

export type ApiError = {
  ok: false;
  unavailable: false;
  error: string;
  code?: string;
  status: number;
};

export type ApiOk<T> = { ok: true; data: T };

export type ApiResult<T> = ApiOk<T> | ApiUnavailable | ApiError;

export type PracticeRecipient = {
  label: "Alex" | "Sam";
  address: string;
};

export type WalletSnapshot = {
  wallet: string;
  solLamports: string;
  coins: Coin[];
  tokenBalances: { mint: string; amount: string }[];
  practiceRecipients: PracticeRecipient[];
  history: HistoryItem[];
};

export type CoinMarket = {
  coin: Coin | null;
  mint: string;
  pool: string;
  config: string;
  creator: string;
  name: string | null;
  symbol: string | null;
  description: string | null;
  artworkPreset: string | null;
  presetId: string | null;
  metadataUri: string | null;
  priceSol?: string;
  quoteReserve?: string;
  baseReserve?: string;
  migrationQuoteThreshold?: string;
  remainingQuoteCapacity?: string;
  progress?: number;
  feeBps?: number;
  currentPoint?: string;
  activationPoint?: string;
  lifecycle?: "trading" | "completed" | "migrated" | "missing";
  fees?: {
    creatorUnclaimedQuoteFee: string;
    creatorClaimedQuoteFee: string;
    creatorTotalQuoteFee: string;
  } | null;
  history?: { signature: string; kind: string; status: string; createdAt: string }[];
};

export type LiveQuote = Quote & {
  tradingFee?: string;
  protocolFee?: string;
  grossFee?: string;
  priceSol?: string;
  remainingQuoteCapacity?: string;
  lifecycle?: "trading" | "completed" | "migrated";
};

export type PreparedLaunch = PreparedTransaction & {
  requiredSigners?: string[];
  coinId?: string | null;
  mint?: string | null;
  pool?: string | null;
};

export type FaucetGrant = {
  signature: string | null;
  status: string;
  amountLamports?: string;
  wallet?: string;
  message?: string;
};

export type FaucetAvailability = {
  enabled: boolean;
  available: boolean;
  reason: string;
  message: string;
  grantLamports: string;
  wallet: string | null;
  grant: FaucetGrant | null;
};

export type SharedConfigs = {
  ready: boolean;
  status: string;
  message: string;
  configs: {
    simple: string | null;
    "anti-sniper": string | null;
    steep: string | null;
    layered: string | null;
  };
};

export type TxStatus = {
  signature: string;
  status: string;
  indexing?: boolean;
  stored?: {
    kind?: string;
    wallet?: string;
    mint?: string | null;
    coinId?: string | null;
  } | null;
};

async function request<T>(
  path: string,
  owner: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
      credentials: "include",
    });
    const text = await response.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        json = null;
      }
    }
    if (response.status === 404 && !(json && typeof json === "object")) {
      return { ok: false, unavailable: true, owner, path, status: 404 };
    }
    if (!response.ok) {
      const record = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
      const error =
        record && typeof record.error === "string"
          ? record.error
          : record && typeof record.message === "string"
            ? record.message
            : `Request failed (${response.status})`;
      const code = record && typeof record.code === "string" ? record.code : undefined;
      return { ok: false, unavailable: false, error, code, status: response.status };
    }
    return { ok: true, data: json as T };
  } catch (error) {
    return {
      ok: false,
      unavailable: false,
      error: error instanceof Error ? error.message : "Network error",
      status: 0,
    };
  }
}

export function getHealth() {
  return request<HealthStatus>("/api/health", "foundation");
}

export function getTreasury() {
  return request<TreasuryStatus>("/api/treasury", "foundation");
}

export function getWallet() {
  return request<WalletSnapshot>("/api/wallet", "wallet");
}

export function getFaucet() {
  return request<FaucetAvailability>("/api/faucet", "funding");
}

export function postFaucet() {
  return request<FaucetGrant>("/api/faucet", "funding", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function getConfigs() {
  return request<SharedConfigs>("/api/configs", "funding");
}

export function prepareTx(body: Record<string, unknown>) {
  return request<PreparedLaunch>("/api/tx/prepare", "chain", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function submitTx(body: { preparedId: string; signedTransactionBase64: string }) {
  return request<{ signature: string; status: string; preparedId: string }>("/api/tx/submit", "chain", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getTx(signature: string) {
  return request<TxStatus>(`/api/tx/${signature}`, "chain");
}

export function postQuote(body: {
  mint: string;
  side: "buy" | "sell";
  amountIn: string;
  slippageBps?: number;
}) {
  return request<LiveQuote>("/api/quote", "chain", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getCoin(mint: string) {
  return request<CoinMarket>(`/api/coins/${mint}`, "chain");
}

export function getMetadata(id: string) {
  return request<Record<string, unknown>>(`/api/metadata/${id}`, "chain");
}

export function getHistory() {
  return request<{ items: HistoryItem[]; cluster?: string }>("/api/history", "inspector");
}

export function historyItems(result: ApiResult<{ items: HistoryItem[]; cluster?: string }>): HistoryItem[] {
  if (!result.ok) return [];
  return result.data.items ?? [];
}
