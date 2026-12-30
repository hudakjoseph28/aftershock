import "server-only";

import { getDevnetClient } from "@/lib/chain/client";
import { ChainError } from "@/lib/chain/errors";
import {
  getChainTx,
  markCoinConfirmed,
  markCoinFailed,
  parseJson,
  updateChainTxStatus,
} from "@/lib/chain/store";
import { parseSignature } from "@/lib/chain/validate";

export async function readTransaction(signatureRaw: string) {
  const signature = parseSignature(signatureRaw);
  const { connection } = await getDevnetClient();
  const stored = await getChainTx(signature);
  const parsed = await connection.getParsedTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });

  if (!parsed) {
    return {
      signature,
      status: stored?.status ?? "pending",
      indexing: true,
      stored: stored
        ? {
            kind: stored.kind,
            wallet: stored.wallet,
            mint: stored.mint,
            coinId: stored.coin_id,
          }
        : null,
      transaction: null,
    };
  }

  const failed = parsed.meta?.err != null;
  const status = failed ? "failed" : "confirmed";
  if (stored) {
    await updateChainTxStatus(signature, status, {
      slot: parsed.slot,
      blockTime: parsed.blockTime,
      err: parsed.meta?.err ?? null,
      fee: parsed.meta?.fee ?? null,
    });
    if (stored.kind === "launch" && stored.mint) {
      if (failed) {
        await markCoinFailed(stored.mint);
      } else {
        await markCoinConfirmed(stored.mint, signature);
      }
    }
  }

  return {
    signature,
    status,
    indexing: false,
    stored: stored
      ? {
          kind: stored.kind,
          wallet: stored.wallet,
          mint: stored.mint,
          coinId: stored.coin_id,
          expected: parseJson(stored.expected),
        }
      : null,
    transaction: parsed,
  };
}

export function assertSignatureParam(value: string): string {
  try {
    return parseSignature(value);
  } catch {
    throw new ChainError(400, "Transaction signature is invalid.", "invalid_signature");
  }
}
