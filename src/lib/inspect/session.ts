import "server-only";

import { readWalletSession } from "@/lib/wallet/server";

export async function readSessionWallet(): Promise<string | null> {
  const session = await readWalletSession();
  return session?.wallet ?? null;
}
