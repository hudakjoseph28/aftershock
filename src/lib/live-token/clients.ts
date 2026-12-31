import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { CpAmm } from "@meteora-ag/cp-amm-sdk";
import { ensureMainnet } from "./rpc";

let dbcClient: DynamicBondingCurveClient | null = null;
let dammClient: CpAmm | null = null;
let dammConnection: Awaited<ReturnType<typeof ensureMainnet>> | null = null;

export async function getDbcClient(): Promise<DynamicBondingCurveClient> {
  const connection = await ensureMainnet();
  if (!dbcClient || dbcClient.connection !== connection) {
    dbcClient = new DynamicBondingCurveClient(connection, "confirmed");
  }
  return dbcClient;
}

export async function getDammClient(): Promise<CpAmm> {
  const connection = await ensureMainnet();
  if (!dammClient || dammConnection !== connection) {
    dammClient = new CpAmm(connection);
    dammConnection = connection;
  }
  return dammClient;
}

export function resetVenueClients(): void {
  dbcClient = null;
  dammClient = null;
  dammConnection = null;
}
