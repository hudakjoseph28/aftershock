import { PublicKey } from "@solana/web3.js";
import { atomsToUi, supplyShareBps } from "@/lib/live-token/amounts";
import { fail } from "@/lib/live-token/errors";
import { loadHolders } from "@/lib/live-token/holders";
import { loadPoolState, type LoadedPool } from "@/lib/live-token/pool";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { ensureMainnet, withRpcRetry } from "@/lib/live-token/rpc";
import type { DrydockResult, LiveHolder } from "@/lib/live-token/contract";
import type { HolderLoad, ResolvedLiveMarket } from "@/lib/live-token/types";
import { loadLaunchEvidence } from "@/lib/live-token/creator";

export interface MarketContext {
  market: ResolvedLiveMarket;
  pool: LoadedPool;
  holders: HolderLoad;
}

export async function loadMarketContext(
  address: string,
): Promise<DrydockResult<MarketContext>> {
  const resolved = await resolveLiveAddress(address);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const pool = await loadPoolState(resolved.value);
    const launch = await loadLaunchEvidence(resolved.value);
    const holderMarket = {
      ...resolved.value,
      creator:
        launch.creator.status === "known" ? launch.creator.wallet : undefined,
    };
    const holders = await loadHolders(
      holderMarket,
      pool.decimals,
      pool.supplyAtoms,
    );
    return {
      ok: true,
      value: { market: holderMarket, pool, holders },
    };
  } catch (error) {
    return fail(
      "unknown-mint",
      error instanceof Error ? error.message : "Market state could not be read.",
      "address",
    );
  }
}

export async function readWalletBag(
  wallet: string,
  mint: string,
  decimals: number,
  supplyAtoms: bigint,
): Promise<LiveHolder | null> {
  try {
    const connection = await ensureMainnet();
    const accounts = await withRpcRetry(() =>
      connection.getTokenAccountsByOwner(new PublicKey(wallet), {
        mint: new PublicKey(mint),
      }),
    );
    let atoms = BigInt(0);
    let tokenAccount: string | undefined;
    for (const row of accounts.value) {
      const data = row.account.data;
      if (data.length < 72) continue;
      atoms += BigInt(data.readBigUInt64LE(64).toString());
      tokenAccount ??= row.pubkey.toBase58();
    }
    return {
      owner: wallet,
      tokenAccount,
      amount: atomsToUi(atoms, decimals),
      supplyShareBps: supplyShareBps(atoms, supplyAtoms),
      isPoolInventory: false,
    };
  } catch {
    return null;
  }
}

export function holderByOwner(
  holders: LiveHolder[],
  owner: string,
): LiveHolder | undefined {
  return holders.find((row) => row.owner === owner);
}
