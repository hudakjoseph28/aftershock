const LAMPORTS_PER_SOL = BigInt("1000000000");
const TOKEN_BASE = BigInt("1000000");

export function shortAddress(address: string, size = 4): string {
  if (address.length <= size * 2 + 1) return address;
  return `${address.slice(0, size)}…${address.slice(-size)}`;
}

export function explorerAddress(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}

export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function formatLamports(lamports: string | bigint, maxFraction = 9): string {
  const value = typeof lamports === "bigint" ? lamports : BigInt(lamports || "0");
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = abs / LAMPORTS_PER_SOL;
  const fraction = (abs % LAMPORTS_PER_SOL).toString().padStart(9, "0").slice(0, maxFraction).replace(/0+$/, "");
  const body = fraction === "" ? whole.toString() : `${whole.toString()}.${fraction}`;
  return negative ? `-${body}` : body;
}

export function formatSol(lamports: string | bigint, maxFraction = 9): string {
  return `${formatLamports(lamports, maxFraction)} SOL`;
}

export function formatTokenAmount(baseUnits: string | bigint, maxFraction = 6): string {
  const value = typeof baseUnits === "bigint" ? baseUnits : BigInt(baseUnits || "0");
  const whole = value / TOKEN_BASE;
  const fraction = (value % TOKEN_BASE).toString().padStart(6, "0").slice(0, maxFraction).replace(/0+$/, "");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === "" ? grouped : `${grouped}.${fraction}`;
}

export function formatPriceSol(price: string): string {
  const numeric = Number(price);
  if (!Number.isFinite(numeric) || numeric === 0) return price;
  if (numeric >= 0.0001) return numeric.toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
  return numeric.toExponential(4);
}

export function formatFeeBps(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

export function formatGraduationSol(lamports: string): string {
  return formatLamports(lamports, 9);
}

export function parseSolToLamports(input: string): bigint | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{0,9})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  const frac = (fraction + "000000000").slice(0, 9);
  return BigInt(whole) * LAMPORTS_PER_SOL + BigInt(frac);
}

export function parseTokensToBase(input: string): bigint | null {
  const trimmed = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{0,6})?$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(".");
  const frac = (fraction + "000000").slice(0, 6);
  return BigInt(whole) * TOKEN_BASE + BigInt(frac);
}

export function percentOf(baseUnits: bigint, percent: number): bigint {
  return (baseUnits * BigInt(percent)) / BigInt(100);
}

export function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function isTicker(value: string): boolean {
  return /^[A-Z0-9]{2,8}$/.test(value);
}

export function looksLikeRecoveryPhrase(value: string): boolean {
  const words = value.trim().split(/\s+/);
  return words.length >= 12 && words.every((word) => /^[a-z]+$/i.test(word));
}
