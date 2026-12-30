/**
 * Public devnet token-account reads for Learn.
 *
 * TODO(wallet/chain): replace with GET /api/wallet when that route lands.
 */

import { Connection, PublicKey } from "@solana/web3.js";
import { DEVNET_RPC_URL } from "@/lib/contract";

export async function readTokenAmount(wallet: string, mint: string): Promise<string> {
  const connection = new Connection(DEVNET_RPC_URL, "confirmed");
  const accounts = await connection.getParsedTokenAccountsByOwner(new PublicKey(wallet), {
    mint: new PublicKey(mint),
  });
  let total = BigInt(0);
  for (const account of accounts.value) {
    const data = account.account.data;
    const amount =
      data && typeof data === "object" && "parsed" in data
        ? (data as { parsed?: { info?: { tokenAmount?: { amount?: string } } } }).parsed?.info?.tokenAmount
            ?.amount
        : undefined;
    if (typeof amount === "string") {
      total += BigInt(amount);
    }
  }
  return total.toString();
}
