import "server-only";

import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { assertDevnet, getConnection } from "@/lib/treasury";
import { ChainError } from "@/lib/chain/errors";

export async function getDevnetClient(): Promise<{
  connection: ReturnType<typeof getConnection>;
  client: DynamicBondingCurveClient;
}> {
  const connection = getConnection();
  try {
    await assertDevnet(connection);
  } catch {
    throw new ChainError(
      503,
      "The RPC endpoint is not Solana devnet.",
      "not_devnet",
    );
  }
  return {
    connection,
    client: new DynamicBondingCurveClient(connection, "confirmed"),
  };
}
