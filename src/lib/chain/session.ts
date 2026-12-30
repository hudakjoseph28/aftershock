import "server-only";

import { PublicKey } from "@solana/web3.js";
import { AuthRequestError } from "@/lib/wallet/origin";
import { readWalletSession, requireWalletSession } from "@/lib/wallet/session";
import { ChainError } from "@/lib/chain/errors";

export type SessionWallet = {
  wallet: string;
  publicKey: PublicKey;
};

export async function requireSession(): Promise<SessionWallet> {
  try {
    const session = await requireWalletSession();
    return toSession(session.wallet);
  } catch (error) {
    if (error instanceof AuthRequestError) {
      throw new ChainError(
        401,
        "Sign in with Phantom before preparing a transaction.",
        "unauthenticated",
      );
    }
    throw error;
  }
}

export async function optionalSession(): Promise<SessionWallet | null> {
  const session = await readWalletSession();
  if (!session) {
    return null;
  }
  return toSession(session.wallet);
}

function toSession(wallet: string): SessionWallet {
  try {
    return { wallet, publicKey: new PublicKey(wallet) };
  } catch {
    throw new ChainError(
      401,
      "Sign in with Phantom before preparing a transaction.",
      "unauthenticated",
    );
  }
}
