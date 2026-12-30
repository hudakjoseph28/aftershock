import { isAddress, isSignature } from "@/lib/inspect/bytes";

const CLUSTER = "cluster=devnet";

function withDevnet(url: string): string {
  if (!url.includes(CLUSTER) || url.includes("cluster=mainnet")) {
    throw new Error("explorer links must use cluster=devnet");
  }
  return url;
}

export function explorerTxUrl(signature: string): string {
  if (!isSignature(signature)) {
    throw new Error("invalid signature");
  }
  return withDevnet(`https://explorer.solana.com/tx/${signature}?${CLUSTER}`);
}

export function explorerAddressUrl(address: string): string {
  if (!isAddress(address)) {
    throw new Error("invalid address");
  }
  return withDevnet(`https://explorer.solana.com/address/${address}?${CLUSTER}`);
}

export function solscanTxUrl(signature: string): string {
  if (!isSignature(signature)) {
    throw new Error("invalid signature");
  }
  return withDevnet(`https://solscan.io/tx/${signature}?${CLUSTER}`);
}

export function solscanAccountUrl(address: string): string {
  if (!isAddress(address)) {
    throw new Error("invalid address");
  }
  return withDevnet(`https://solscan.io/account/${address}?${CLUSTER}`);
}

export function solscanTokenUrl(mint: string): string {
  if (!isAddress(mint)) {
    throw new Error("invalid mint");
  }
  return withDevnet(`https://solscan.io/token/${mint}?${CLUSTER}`);
}

export function accountLinks(address: string, mint = false): {
  explorer: string;
  solscan: string;
} {
  return {
    explorer: explorerAddressUrl(address),
    solscan: mint ? solscanTokenUrl(address) : solscanAccountUrl(address),
  };
}
