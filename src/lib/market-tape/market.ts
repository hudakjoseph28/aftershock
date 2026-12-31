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
  onMarket?: (context: MarketContext) => void,
): Promise<DrydockResult<MarketContext>> {
  const resolved = await resolveLiveAddress(address);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    // Pool, creator, and holder reads are independent; run them together.
    const [pool, launch] = await Promise.all([
      loadPoolState(resolved.value),
      loadLaunchEvidence(resolved.value).catch(() => null),
    ]);
    const holderMarket = {
      ...resolved.value,
      creator:
        launch?.creator.status === "known"
          ? launch.creator.wallet
          : resolved.value.creator,
    };
    onMarket?.({
      market: holderMarket,
      pool,
      holders: {
        holders: [],
        inventory: [],
        freshness: {
          status: "unknown",
          fetchedAtUnix: null,
          reason: "Holder data did not arrive before the analytics time limit.",
        },
      },
    });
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

const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
);
const ASSOCIATED_TOKEN_PROGRAM = new PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
);

/** Returns the bag, null when neither ATA exists, or undefined when unreadable. */
async function readAtaBag(
  connection: Awaited<ReturnType<typeof ensureMainnet>>,
  wallet: string,
  mint: string,
  decimals: number,
  supplyAtoms: bigint,
): Promise<LiveHolder | null | undefined> {
  try {
    const owner = new PublicKey(wallet);
    const mintKey = new PublicKey(mint);
    const addresses = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM.toBase58()].map(
      (program) =>
        PublicKey.findProgramAddressSync(
          [owner.toBuffer(), new PublicKey(program).toBuffer(), mintKey.toBuffer()],
          ASSOCIATED_TOKEN_PROGRAM,
        )[0],
    );
    let atoms = BigInt(0);
    let tokenAccount: string | undefined;
    let readable = false;
    for (const address of addresses) {
      const info = await withRpcRetry(() => connection.getAccountInfo(address));
      readable = true;
      if (!info || info.data.length < 72) continue;
      atoms += BigInt(info.data.readBigUInt64LE(64).toString());
      tokenAccount ??= address.toBase58();
    }
    if (!readable) return undefined;
    if (!tokenAccount) return null;
    return {
      owner: wallet,
      tokenAccount,
      amount: atomsToUi(atoms, decimals),
      supplyShareBps: supplyShareBps(atoms, supplyAtoms),
      isPoolInventory: false,
    };
  } catch {
    return undefined;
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
    // publicnode rejects getTokenAccountsByOwner, so read the wallet's
    // associated token accounts (classic SPL and Token-2022) with getAccountInfo.
    const ata = await readAtaBag(connection, wallet, mint, decimals, supplyAtoms);
    if (ata !== undefined) return ata;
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
