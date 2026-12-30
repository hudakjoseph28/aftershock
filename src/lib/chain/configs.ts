import "server-only";

import { PublicKey } from "@solana/web3.js";
import type { DynamicBondingCurveClient, PoolConfig } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getSharedConfigs, isSharedPresetId, type SharedPresetId } from "@/lib/configs";
import { ChainError } from "@/lib/chain/errors";
import type { ChainPresetId } from "@/lib/chain/validate";

export async function requireSharedConfig(
  client: DynamicBondingCurveClient,
  presetId: ChainPresetId,
): Promise<{ address: PublicKey; config: PoolConfig }> {
  if (!isSharedPresetId(presetId)) {
    throw new ChainError(400, "Unknown launch preset.", "invalid_input");
  }
  const status = await getSharedConfigs();
  const raw = status.configs[presetId as SharedPresetId];
  if (!status.ready || !raw) {
    throw new ChainError(
      503,
      status.message ||
        "Shared DBC configs are not created yet. Launch is unavailable until those configs exist.",
      "configs_missing",
    );
  }
  const address = parseConfigKey(raw);
  const config = await client.state.getPoolConfig(address);
  if (!config) {
    throw new ChainError(
      503,
      "Shared DBC configs are not created yet. Launch is unavailable until those configs exist.",
      "configs_missing",
    );
  }
  return { address, config };
}

function parseConfigKey(value: string): PublicKey {
  try {
    return new PublicKey(value);
  } catch {
    throw new ChainError(
      503,
      "Shared DBC configs are not created yet. Launch is unavailable until those configs exist.",
      "configs_missing",
    );
  }
}
