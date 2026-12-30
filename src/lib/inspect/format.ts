import { LAMPORTS_PER_SOL } from "@/lib/inspect/ids";

export function formatUnits(amount: string, decimals: number, minFraction = 0): string {
  const negative = amount.startsWith("-");
  const raw = negative ? amount.slice(1) : amount;
  const value = BigInt(raw === "" ? "0" : raw);
  const base = BigInt(10) ** BigInt(decimals);
  const whole = value / base;
  let fraction = (value % base).toString().padStart(decimals, "0");
  if (minFraction <= 0) {
    fraction = fraction.replace(/0+$/, "");
  } else if (fraction.length > minFraction) {
    const trimmed = fraction.replace(/0+$/, "");
    fraction = trimmed.length >= minFraction ? trimmed : fraction.slice(0, minFraction);
  }
  const body = fraction === "" ? whole.toString() : `${whole.toString()}.${fraction}`;
  return negative && value !== BigInt(0) ? `-${body}` : body;
}

export function formatSolLamports(lamports: string): string {
  const value = BigInt(lamports);
  const abs = value < BigInt(0) ? -value : value;
  const minFraction = abs > BigInt(0) && abs < BigInt(1000000) ? 9 : 0;
  return formatUnits(lamports, 9, minFraction);
}

export function formatTokenAmount(amount: string, decimals: number): string {
  return formatUnits(amount, decimals, 0);
}

export function signedDisplay(amount: string, display: string): string {
  if (amount.startsWith("-") || display.startsWith("-") || display === "0") {
    return display;
  }
  return `+${display}`;
}

export function lamportsToSolString(lamports: bigint): string {
  return lamports.toString();
}

export function absBigInt(value: bigint): bigint {
  return value < BigInt(0) ? -value : value;
}

export { LAMPORTS_PER_SOL };
