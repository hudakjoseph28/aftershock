import "server-only";

import { PublicKey } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  DBC_POOL_AUTHORITY,
  DBC_PROGRAM_ID,
  METADATA_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WRAPPED_SOL_MINT,
} from "@/lib/inspect/ids";
import type { LabelContext } from "@/lib/inspect/types";

export type ResolvedLabel = {
  label: string;
  role: string;
};

function ata(owner: string, mint: string): string | null {
  try {
    const [address] = PublicKey.findProgramAddressSync(
      [
        new PublicKey(owner).toBuffer(),
        new PublicKey(TOKEN_PROGRAM_ID).toBuffer(),
        new PublicKey(mint).toBuffer(),
      ],
      new PublicKey(ASSOCIATED_TOKEN_PROGRAM_ID),
    );
    return address.toBase58();
  } catch {
    return null;
  }
}

export function associatedTokenAddress(owner: string, mint: string): string | null {
  return ata(owner, mint);
}

export function labelAddress(
  address: string,
  context: LabelContext,
  tokenOwner?: string | null,
): ResolvedLabel | null {
  const mint = context.mint ?? null;
  const you = context.you ?? null;
  const alex = context.alex ?? null;
  const sam = context.sam ?? null;
  const classmate = context.classmate ?? null;

  if (you && address === you) {
    return { label: "You", role: "wallet" };
  }
  if (you && mint && address === ata(you, mint)) {
    return { label: "You token account", role: "token-account" };
  }
  if (you && address === ata(you, WRAPPED_SOL_MINT)) {
    return { label: "You wrapped SOL", role: "token-account" };
  }
  if (tokenOwner && you && tokenOwner === you) {
    return { label: "You token account", role: "token-account" };
  }

  if (alex && address === alex) {
    return { label: "Alex", role: "recipient" };
  }
  if (alex && mint && address === ata(alex, mint)) {
    return { label: "Alex token account", role: "token-account" };
  }
  if (tokenOwner && alex && tokenOwner === alex) {
    return { label: "Alex token account", role: "token-account" };
  }

  if (sam && address === sam) {
    return { label: "Sam", role: "recipient" };
  }
  if (sam && mint && address === ata(sam, mint)) {
    return { label: "Sam token account", role: "token-account" };
  }
  if (tokenOwner && sam && tokenOwner === sam) {
    return { label: "Sam token account", role: "token-account" };
  }

  if (classmate && address === classmate) {
    return { label: "Classmate", role: "recipient" };
  }
  if (classmate && mint && address === ata(classmate, mint)) {
    return { label: "Classmate token account", role: "token-account" };
  }
  if (tokenOwner && classmate && tokenOwner === classmate) {
    return { label: "Classmate token account", role: "token-account" };
  }

  if (context.faucet && address === context.faucet) {
    return { label: "faucet", role: "faucet" };
  }

  if (context.pool && address === context.pool) {
    return { label: "pool", role: "pool" };
  }
  if (context.baseVault && address === context.baseVault) {
    return { label: "pool", role: "pool-vault" };
  }
  if (context.quoteVault && address === context.quoteVault) {
    return { label: "pool", role: "pool-vault" };
  }
  if (tokenOwner === DBC_POOL_AUTHORITY && (address === context.baseVault || address === context.quoteVault)) {
    return { label: "pool", role: "pool-vault" };
  }

  if (address === DBC_PROGRAM_ID || address === DBC_POOL_AUTHORITY) {
    return { label: "Meteora DBC", role: "program" };
  }
  if (address === METADATA_PROGRAM_ID) {
    return { label: "Token metadata", role: "program" };
  }
  if (mint && address === mint) {
    return { label: "Mint", role: "mint" };
  }
  if (address === WRAPPED_SOL_MINT) {
    return { label: "Wrapped SOL", role: "mint" };
  }
  return null;
}

export function displayLabel(address: string, context: LabelContext, tokenOwner?: string | null): string {
  return labelAddress(address, context, tokenOwner)?.label ?? address;
}

export function personLabel(address: string, context: LabelContext): string | null {
  if (context.you && address === context.you) return "You";
  if (context.alex && address === context.alex) return "Alex";
  if (context.sam && address === context.sam) return "Sam";
  if (context.classmate && address === context.classmate) return "Classmate";
  if (context.faucet && address === context.faucet) return "faucet";
  return null;
}
