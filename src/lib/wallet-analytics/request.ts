import { isContractAddress } from "@/lib/live-token/address";
import { asNumber, clampInt } from "@/lib/market-tape/numbers";
import type { WalletAnalyticsRequest, WalletAnalyticsResult } from "./types";

export const DEFAULT_TRADE_LIMIT = 20;
export const MAX_TRADE_LIMIT = 50;
export const DEFAULT_LARGE_SELL_SOL = 1;
export const DEFAULT_HOP_LIMIT = 2;
export const MAX_HOP_LIMIT = 2;
export const DEFAULT_TOP_HOLDERS = 10;
export const MAX_WALLETS = 25;

export interface NormalizedWalletAnalyticsRequest {
  address: string;
  wallets: string[] | null;
  tradeLimit: number;
  largeSellSol: number;
  hopLimit: number;
}

function fail<T>(message: string, field?: string): WalletAnalyticsResult<T> {
  return {
    ok: false,
    error: field
      ? { code: "invalid-request", message, field }
      : { code: "invalid-request", message },
  };
}

export function normalizeWalletList(
  wallets: unknown,
): WalletAnalyticsResult<string[]> {
  if (!Array.isArray(wallets)) {
    return fail("wallets must be a list of Solana addresses.", "wallets");
  }
  if (wallets.length > MAX_WALLETS) {
    return fail(`At most ${MAX_WALLETS} wallets can be analyzed in one request.`, "wallets");
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of wallets) {
    if (typeof raw !== "string" || !isContractAddress(raw.trim())) {
      return fail("Each wallet must be a Solana address.", "wallets");
    }
    const wallet = raw.trim();
    if (!seen.has(wallet)) {
      seen.add(wallet);
      out.push(wallet);
    }
  }
  return { ok: true, value: out };
}

export function normalizeWalletAnalyticsRequest(
  req: WalletAnalyticsRequest | null | undefined,
): WalletAnalyticsResult<NormalizedWalletAnalyticsRequest> {
  if (!req || typeof req !== "object") {
    return fail("JSON body is required.");
  }
  const address = (req.address ?? req.mint ?? "").trim();
  if (!address) {
    return fail("address is required", "address");
  }
  if (!isContractAddress(address)) {
    return fail("address is not a Solana account", "address");
  }

  let wallets: string[] | null = null;
  if (req.wallets !== undefined) {
    if (!Array.isArray(req.wallets)) {
      return fail("wallets must be a list of Solana addresses.", "wallets");
    }
    if (req.wallets.length > 0) {
      const normalized = normalizeWalletList(req.wallets);
      if (!normalized.ok) return normalized;
      wallets = normalized.value;
    }
  }

  if (req.tradeLimit !== undefined && !Number.isFinite(Number(req.tradeLimit))) {
    return fail("tradeLimit must be a number.", "tradeLimit");
  }
  if (req.hopLimit !== undefined && !Number.isFinite(Number(req.hopLimit))) {
    return fail("hopLimit must be a number.", "hopLimit");
  }
  const hopLimit = clampInt(req.hopLimit, DEFAULT_HOP_LIMIT, 1, MAX_HOP_LIMIT);
  if (req.hopLimit !== undefined && Number(req.hopLimit) > MAX_HOP_LIMIT) {
    return fail("hopLimit max is 2.", "hopLimit");
  }

  let largeSellSol = DEFAULT_LARGE_SELL_SOL;
  if (req.largeSellSol !== undefined && req.largeSellSol !== null && req.largeSellSol !== "") {
    largeSellSol = asNumber(req.largeSellSol);
    if (!Number.isFinite(largeSellSol) || largeSellSol < 0) {
      return fail("largeSellSol must be a non-negative SOL amount.", "largeSellSol");
    }
  }

  return {
    ok: true,
    value: {
      address,
      wallets,
      tradeLimit: clampInt(req.tradeLimit, DEFAULT_TRADE_LIMIT, 1, MAX_TRADE_LIMIT),
      largeSellSol,
      hopLimit,
    },
  };
}
