import { TOKEN_DECIMALS } from "@/lib/contract";

const LAMPORTS_PER_SOL = BigInt("1000000000");
const TOKEN_BASE = BigInt(10) ** BigInt(TOKEN_DECIMALS);

export function shortenAddress(value: string, size = 4): string {
  if (value.length <= size * 2 + 1) return value;
  return `${value.slice(0, size)}…${value.slice(-size)}`;
}

export function formatLamports(lamports: string | bigint, digits = 4): string {
  const value = typeof lamports === "bigint" ? lamports : BigInt(lamports || "0");
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = abs / LAMPORTS_PER_SOL;
  const frac = abs % LAMPORTS_PER_SOL;
  const fracText = frac.toString().padStart(9, "0").slice(0, digits).replace(/0+$/, "");
  const body = fracText ? `${whole.toString()}.${fracText}` : whole.toString();
  return `${negative ? "-" : ""}${body}`;
}

export function formatLamportsExact(lamports: string | bigint, digits = 9): string {
  const value = typeof lamports === "bigint" ? lamports : BigInt(lamports || "0");
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = abs / LAMPORTS_PER_SOL;
  const frac = (abs % LAMPORTS_PER_SOL).toString().padStart(9, "0").slice(0, digits);
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

export function formatTokenAmount(baseUnits: string | bigint, digits = 6): string {
  const value = typeof baseUnits === "bigint" ? baseUnits : BigInt(baseUnits || "0");
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = abs / TOKEN_BASE;
  const frac = abs % TOKEN_BASE;
  const fracText = frac.toString().padStart(TOKEN_DECIMALS, "0").slice(0, digits).replace(/0+$/, "");
  const body = fracText ? `${whole.toString()}.${fracText}` : whole.toString();
  return `${negative ? "-" : ""}${body}`;
}

export function parseSolToLamports(input: string): string | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,9})?$/.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const lamports = BigInt(whole) * LAMPORTS_PER_SOL + BigInt(frac.padEnd(9, "0"));
  return lamports.toString();
}

export function parseTokenToBaseUnits(input: string): string | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const amount = BigInt(whole) * TOKEN_BASE + BigInt(frac.padEnd(TOKEN_DECIMALS, "0"));
  return amount.toString();
}

export function percentOf(amount: string, percent: bigint): string {
  return ((BigInt(amount || "0") * percent) / BigInt(100)).toString();
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function looksLikeRecoveryPhrase(value: string): boolean {
  const words = value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length !== 12 && words.length !== 24) return false;
  return words.every((word) => /^[a-z]+$/.test(word));
}

export function isLikelyPublicKey(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}

export function feeBpsLabel(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2)}%`;
}

export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function solscanTx(signature: string): string {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

export function explorerAddress(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}

export function solscanAddress(address: string): string {
  return `https://solscan.io/account/${address}?cluster=devnet`;
}
