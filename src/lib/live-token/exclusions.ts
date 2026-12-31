import { PublicKey } from "@solana/web3.js";
import type { LiveHolder } from "./contract";
import {
  DAMM_V1_PROGRAM_ID,
  DAMM_V2_POOL_AUTHORITY,
  DAMM_V2_PROGRAM_ID,
  DBC_POOL_AUTHORITY,
  DBC_PROGRAM_ID,
  DLMM_PROGRAM_ID,
  INCINERATOR,
  JUPITER_LOCK_PROGRAM_ID,
  METEORA_ALPHA_VAULT_PROGRAM_ID,
  METEORA_VAULT_PROGRAM_ID,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  PUMPFUN_PROGRAM_ID,
  PUMPSWAP_PROGRAM_ID,
  RAYDIUM_AMM_PROGRAM_ID,
  RAYDIUM_CLMM_PROGRAM_ID,
  RAYDIUM_CPMM_PROGRAM_ID,
  RAYDIUM_LAUNCHLAB_PROGRAM_ID,
  STREAMFLOW_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "./constants";
import type { ResolvedLiveMarket } from "./types";

export const EXCLUSION_KINDS = [
  "pool-vault",
  "lp-vault",
  "burn",
  "incinerator",
  "cex-hot-wallet",
  "streamflow-lock",
  "jupiter-lock",
  "meteora-lock",
  "pumpfun-bonding-curve",
  "program-owned",
  "locker",
  "vesting",
  "damm-vault",
  "curve-vault",
] as const;

export type ExclusionKind = (typeof EXCLUSION_KINDS)[number];

export interface HolderExclusion {
  exclusionKind: ExclusionKind;
  label: string;
  reason: string;
  excludedFromSellImpact: true;
}

export interface ExcludedHolderRow {
  wallet: string;
  owner: string;
  amount: string;
  supplyShareBps: number;
  label: string;
  exclusionKind: ExclusionKind;
  reason: string;
  excludedFromSellImpact: true;
}

export interface ClassifyExclusionInput {
  owner: string;
  tokenAccount?: string;
  ownerProgram?: string | null;
  tokenAccountProgram?: string | null;
  frozen?: boolean;
  knownName?: string | null;
  knownType?: string | null;
  market?: Pick<
    ResolvedLiveMarket,
    | "mint"
    | "dbcPoolAddress"
    | "dammV2PoolAddress"
    | "activePoolAddress"
    | "baseVault"
    | "quoteVault"
    | "dammBaseVault"
    | "dammQuoteVault"
    | "activeVenue"
  >;
  extraExcluded?: Iterable<string>;
}

const DISPLAY_LABEL: Record<ExclusionKind, string> = {
  "pool-vault": "Pool vault",
  "lp-vault": "LP vault",
  burn: "Burn",
  incinerator: "Incinerator",
  "cex-hot-wallet": "CEX hot wallet",
  "streamflow-lock": "Streamflow lock",
  "jupiter-lock": "Jupiter Lock",
  "meteora-lock": "Meteora lock",
  "pumpfun-bonding-curve": "pump.fun curve",
  "program-owned": "Program-owned",
  locker: "Locker",
  vesting: "Vesting",
  "damm-vault": "DAMM vault",
  "curve-vault": "Curve vault",
};

const V6_REASON: Partial<Record<ExclusionKind, string>> = {
  "pool-vault": "pool",
  "lp-vault": "lp",
  locker: "locker",
  vesting: "vesting",
  "program-owned": "program",
  "curve-vault": "curve-vault",
  "damm-vault": "damm-vault",
};

const BURN_ADDRESSES = new Set([SYSTEM_PROGRAM_ID]);

const STREAMFLOW_PROGRAMS = new Set([
  STREAMFLOW_PROGRAM_ID,
  "strmdbLr6w7QNmsiEXyFwWg3VSfg1GiELgU27P8aCGw",
  "strn1sS2qKxs7SgJ1xx4trPKSWdqxFim6HFG9ETXiCL",
  "aSTRM2NKoKxNnkmLWk9sz3k74gKBk9t7bpPrTGxMszH",
]);

const LOCK_PROGRAMS = new Set([JUPITER_LOCK_PROGRAM_ID]);

const POOL_PROGRAMS = new Set([
  DBC_PROGRAM_ID,
  DAMM_V1_PROGRAM_ID,
  DAMM_V2_PROGRAM_ID,
  DLMM_PROGRAM_ID,
  PUMPSWAP_PROGRAM_ID,
  RAYDIUM_AMM_PROGRAM_ID,
  RAYDIUM_CPMM_PROGRAM_ID,
  RAYDIUM_CLMM_PROGRAM_ID,
  RAYDIUM_LAUNCHLAB_PROGRAM_ID,
  ORCA_WHIRLPOOL_PROGRAM_ID,
  METEORA_VAULT_PROGRAM_ID,
]);

const USER_PROGRAMS = new Set([
  SYSTEM_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
]);

/** Well-known AMM authorities that hold pool inventory. */
const KNOWN_LP_AUTHORITIES = new Set([
  "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", // Raydium AMM authority
  DAMM_V2_POOL_AUTHORITY,
  DBC_POOL_AUTHORITY,
]);

/**
 * Known CEX hot wallets. These are ordinary system accounts, so they
 * stay sellable unless they are on this list.
 */
export const CEX_HOT_WALLETS = new Set([
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", // Binance
  "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9", // Binance
  "H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS", // Coinbase
  "GJRs4FwHtemZ5ZE9x3FNvJ8TMwitKTh21yxdRPqn7npE", // Coinbase
  "AobVSwdW9BbpMdJvTqeCN4hPAmh4rHm7vwLnQ5ATSyrS", // Coinbase / Crypto.com
  "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5", // Kraken
  "5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD", // OKX
  "C68a6RCGLiPskbPYtAcsCjhG8tfTWYcoB4JjCrXFdqyo", // OKX
  "9un5wqE3q4oCjyrDkwsdD48KteCJitQX5978Vh7KKxHo", // OKX
  "AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2", // Bybit
  "6FEVkH17P9y8Q9aCkDdPcMDjvj7SVxrTETaYEm8f51Jy", // Crypto.com
  "BmFdpraQhkiDQE6SnfG5omcA1VwzqfXrwtNYBwWTymy6", // KuCoin
  "A77HErqtfN1hLLpvZ9pCtu66FEtM8BveoaKbbMoZ4RiR", // Bitget
]);

export function exclusionLabel(kind: ExclusionKind): string {
  return DISPLAY_LABEL[kind];
}

export function exclusionReason(kind: ExclusionKind): string {
  return V6_REASON[kind] ?? kind;
}

export function exclusionOf(kind: ExclusionKind): HolderExclusion {
  return {
    exclusionKind: kind,
    label: DISPLAY_LABEL[kind],
    reason: exclusionReason(kind),
    excludedFromSellImpact: true,
  };
}

function tryPda(mint: string): string | null {
  try {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from("bonding-curve"), new PublicKey(mint).toBuffer()],
      new PublicKey(PUMPFUN_PROGRAM_ID),
    );
    return pda.toBase58();
  } catch {
    return null;
  }
}

export function pumpfunBondingCurveAddress(mint: string): string | null {
  return tryPda(mint);
}

function onCurve(address: string): boolean | null {
  try {
    return PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return null;
  }
}

function textOf(...parts: Array<string | null | undefined>): string {
  return parts
    .filter((part): part is string => Boolean(part))
    .join(" ")
    .toUpperCase();
}

function kindFromKnownAccount(
  name?: string | null,
  type?: string | null,
): ExclusionKind | null {
  const text = textOf(name, type);
  if (!text) return null;
  if (text.includes("CREATOR") && !text.includes("LOCK")) return null;
  if (text.includes("STREAMFLOW")) return "streamflow-lock";
  if (text.includes("JUPITER") && text.includes("LOCK")) return "jupiter-lock";
  if (text.includes("METEORA") && text.includes("LOCK")) return "meteora-lock";
  if (text.includes("PUMP FUN") && !text.includes("AMM")) {
    return "pumpfun-bonding-curve";
  }
  if (text.includes("PUMP.FUN") && !text.includes("AMM")) {
    return "pumpfun-bonding-curve";
  }
  if (
    text.includes("BINANCE") ||
    text.includes("COINBASE") ||
    text.includes("KRAKEN") ||
    text.includes("OKX") ||
    text.includes("BYBIT") ||
    text.includes("KUCOIN") ||
    text.includes("BITGET") ||
    text.includes("CEX") ||
    text.includes("EXCHANGE")
  ) {
    return "cex-hot-wallet";
  }
  if (text.includes("INCINERATOR")) return "incinerator";
  if (text.includes("BURN")) return "burn";
  if (text.includes("VEST")) return "vesting";
  if ((type ?? "").toUpperCase() === "LOCKER" || text.includes("LOCK") || text.includes("STAKE")) {
    return "locker";
  }
  if (
    (type ?? "").toUpperCase() === "AMM" ||
    (type ?? "").toUpperCase() === "LP" ||
    text.includes("POOL") ||
    text.includes("VAULT") ||
    text.includes("POSITION") ||
    text.includes(" LP")
  ) {
    return text.includes("POSITION") || text.includes(" LP") || (type ?? "").toUpperCase() === "LP"
      ? "lp-vault"
      : "pool-vault";
  }
  if (type) return "pool-vault";
  return null;
}

function kindFromProgram(
  program: string | null | undefined,
  knownName?: string | null,
): ExclusionKind | null {
  if (!program) return null;
  if (STREAMFLOW_PROGRAMS.has(program)) return "streamflow-lock";
  if (LOCK_PROGRAMS.has(program)) {
    const text = textOf(knownName);
    if (text.includes("METEORA")) return "meteora-lock";
    return "jupiter-lock";
  }
  if (program === PUMPFUN_PROGRAM_ID) return "pumpfun-bonding-curve";
  if (program === METEORA_ALPHA_VAULT_PROGRAM_ID) return "meteora-lock";
  if (program === DBC_PROGRAM_ID) return "curve-vault";
  if (program === DAMM_V2_PROGRAM_ID || program === DAMM_V1_PROGRAM_ID) {
    return "damm-vault";
  }
  if (POOL_PROGRAMS.has(program)) return "lp-vault";
  if (!USER_PROGRAMS.has(program)) return "program-owned";
  return null;
}

function marketAddresses(
  market?: ClassifyExclusionInput["market"],
): { pools: Set<string>; vaults: Set<string>; curve: string | null } {
  const pools = new Set<string>();
  const vaults = new Set<string>();
  if (!market) return { pools, vaults, curve: null };
  for (const value of [
    market.dbcPoolAddress,
    market.dammV2PoolAddress,
    market.activePoolAddress,
  ]) {
    if (value) pools.add(value);
  }
  for (const value of [
    market.baseVault,
    market.quoteVault,
    market.dammBaseVault,
    market.dammQuoteVault,
  ]) {
    if (value) vaults.add(value);
  }
  return {
    pools,
    vaults,
    curve: market.mint ? tryPda(market.mint) : null,
  };
}

export function classifyHolderExclusion(
  input: ClassifyExclusionInput,
): HolderExclusion | null {
  const owner = input.owner?.trim() ?? "";
  const tokenAccount = input.tokenAccount?.trim() ?? "";
  if (!owner && !tokenAccount) return null;

  const addresses = [owner, tokenAccount].filter(Boolean);
  const { pools, vaults, curve } = marketAddresses(input.market);
  const extra = new Set(input.extraExcluded ?? []);

  if (addresses.includes(INCINERATOR) || owner === INCINERATOR) {
    return exclusionOf("incinerator");
  }
  if (addresses.some((address) => BURN_ADDRESSES.has(address))) {
    return exclusionOf("burn");
  }
  if (addresses.some((address) => CEX_HOT_WALLETS.has(address))) {
    return exclusionOf("cex-hot-wallet");
  }
  if (
    curve &&
    (addresses.includes(curve) ||
      (input.market?.activeVenue === "pumpfun-curve" &&
        (pools.has(owner) || pools.has(tokenAccount))))
  ) {
    return exclusionOf("pumpfun-bonding-curve");
  }
  if (owner === DBC_POOL_AUTHORITY || tokenAccount === input.market?.baseVault) {
    return exclusionOf("curve-vault");
  }
  if (owner === DAMM_V2_POOL_AUTHORITY) {
    return exclusionOf("damm-vault");
  }
  if (KNOWN_LP_AUTHORITIES.has(owner)) {
    return exclusionOf("lp-vault");
  }
  if (vaults.has(tokenAccount) || vaults.has(owner) || pools.has(owner) || pools.has(tokenAccount)) {
    return exclusionOf("pool-vault");
  }
  if (extra.has(owner) || extra.has(tokenAccount)) {
    const known = kindFromKnownAccount(input.knownName, input.knownType);
    return exclusionOf(known ?? "pool-vault");
  }

  const known = kindFromKnownAccount(input.knownName, input.knownType);
  if (known) return exclusionOf(known);

  const fromOwnerProgram = kindFromProgram(input.ownerProgram, input.knownName);
  if (fromOwnerProgram) return exclusionOf(fromOwnerProgram);
  const fromTokenProgram = kindFromProgram(
    input.tokenAccountProgram,
    input.knownName,
  );
  if (
    fromTokenProgram &&
    input.tokenAccountProgram !== TOKEN_PROGRAM_ID &&
    input.tokenAccountProgram !== TOKEN_2022_PROGRAM_ID
  ) {
    return exclusionOf(fromTokenProgram);
  }

  if (input.frozen) return exclusionOf("program-owned");

  const curveCheck = owner ? onCurve(owner) : null;
  if (curveCheck === false) return exclusionOf("program-owned");

  return null;
}

export function isExcludedFromSellImpact(
  holder: Pick<LiveHolder, "isPoolInventory" | "excludedFromSellImpact">,
): boolean {
  return holder.excludedFromSellImpact === true || holder.isPoolInventory === true;
}

export function sellableHolders<T extends Pick<LiveHolder, "isPoolInventory" | "excludedFromSellImpact">>(
  holders: T[],
): T[] {
  return holders.filter((row) => !isExcludedFromSellImpact(row));
}

export function stampSellableHolder(holder: LiveHolder): LiveHolder {
  return {
    ...holder,
    wallet: holder.wallet ?? holder.owner,
    exclusionKind: holder.exclusionKind ?? null,
    excludedFromSellImpact: holder.excludedFromSellImpact ?? false,
  };
}

export function stampExcludedHolder(
  holder: LiveHolder,
  exclusion: HolderExclusion,
): LiveHolder {
  return {
    ...holder,
    wallet: holder.wallet ?? holder.owner,
    label: exclusion.label,
    isPoolInventory: true,
    exclusionKind: exclusion.exclusionKind,
    excludedFromSellImpact: true,
    exclusionReason: exclusion.reason,
  };
}

export function excludedRowFromHolder(holder: LiveHolder): ExcludedHolderRow | null {
  const kind = holder.exclusionKind;
  if (!kind || holder.excludedFromSellImpact !== true) {
    if (!holder.isPoolInventory) return null;
  }
  const exclusion =
    kind != null
      ? exclusionOf(kind)
      : classifyHolderExclusion({
          owner: holder.owner,
          tokenAccount: holder.tokenAccount,
          knownName: holder.label,
        }) ?? exclusionOf("pool-vault");
  return {
    wallet: holder.wallet ?? holder.owner,
    owner: holder.owner,
    amount: holder.amount,
    supplyShareBps: holder.supplyShareBps,
    label: holder.label ?? exclusion.label,
    exclusionKind: holder.exclusionKind ?? exclusion.exclusionKind,
    reason: holder.exclusionReason ?? exclusion.reason,
    excludedFromSellImpact: true,
  };
}

export function excludedRowsFromInventory(
  inventory: LiveHolder[],
): ExcludedHolderRow[] {
  const rows: ExcludedHolderRow[] = [];
  const seen = new Set<string>();
  for (const holder of inventory) {
    const row = excludedRowFromHolder(holder);
    if (!row) continue;
    const key = `${row.owner}:${holder.tokenAccount ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  return rows;
}

export function classifyKnownAddress(address: string): HolderExclusion | null {
  return classifyHolderExclusion({ owner: address });
}
