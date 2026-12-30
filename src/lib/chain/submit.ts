import "server-only";

import { randomUUID } from "node:crypto";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  DYNAMIC_BONDING_CURVE_PROGRAM_ID,
  METAPLEX_PROGRAM_ID,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import bs58 from "bs58";
import { hashMessage } from "@/lib/chain/amounts";
import { getDevnetClient } from "@/lib/chain/client";
import { ChainError } from "@/lib/chain/errors";
import type { SessionWallet } from "@/lib/chain/session";
import {
  getPrepared,
  insertChainTx,
  markPreparedSubmitted,
  parseJson,
} from "@/lib/chain/store";
import { asRecord, rejectSecretMaterial, requireString } from "@/lib/chain/validate";
import { getTreasuryAddress } from "@/lib/treasury";
import type { TransactionKind } from "@/lib/contract";

const ALLOWED_PROGRAMS: Record<string, Set<string>> = {
  launch: new Set([
    DYNAMIC_BONDING_CURVE_PROGRAM_ID.toBase58(),
    METAPLEX_PROGRAM_ID.toBase58(),
    SystemProgram.programId.toBase58(),
    TOKEN_PROGRAM_ID.toBase58(),
    ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
    ComputeBudgetProgram.programId.toBase58(),
  ]),
  buy: swapPrograms(),
  sell: swapPrograms(),
  transfer: new Set([
    SystemProgram.programId.toBase58(),
    TOKEN_PROGRAM_ID.toBase58(),
    ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
    ComputeBudgetProgram.programId.toBase58(),
  ]),
};

export async function submitTransaction(
  session: SessionWallet,
  body: unknown,
): Promise<{ signature: string; status: "pending"; preparedId: string }> {
  rejectSecretMaterial(body);
  const input = asRecord(body);
  const preparedId = requireString(input, "preparedId");
  const signedBase64 = requireString(input, "signedTransactionBase64");

  const prepared = await getPrepared(preparedId);
  if (!prepared || prepared.wallet !== session.wallet) {
    throw new ChainError(404, "Prepared transaction was not found.", "prepared_missing");
  }
  if (prepared.fee_payer !== session.wallet) {
    throw new ChainError(403, "The session wallet must be the fee payer.", "forbidden");
  }

  const { connection } = await getDevnetClient();

  if (prepared.signature) {
    await rebroadcastIfNeeded(connection, prepared.signature, signedBase64, prepared.message_base64);
    return { signature: prepared.signature, status: "pending", preparedId };
  }

  if (new Date(prepared.expires_at).getTime() <= Date.now()) {
    throw new ChainError(409, "This prepared transaction expired. Build a new one.", "prepared_expired");
  }

  let signed: Transaction;
  try {
    signed = Transaction.from(Buffer.from(signedBase64, "base64"));
  } catch {
    throw new ChainError(400, "Signed transaction could not be decoded.", "invalid_transaction");
  }

  const signedMessage = signed.serializeMessage();
  const preparedMessage = Buffer.from(prepared.message_base64, "base64");
  if (!signedMessage.equals(preparedMessage) || hashMessage(signedMessage) !== prepared.message_hash) {
    throw new ChainError(
      400,
      "Signed transaction does not match the prepared message.",
      "message_mismatch",
    );
  }

  if (!signed.feePayer || signed.feePayer.toBase58() !== session.wallet) {
    throw new ChainError(400, "Fee payer must be the session wallet.", "invalid_fee_payer");
  }
  if (signed.recentBlockhash !== prepared.blockhash) {
    throw new ChainError(400, "Signed transaction blockhash does not match the prepared transaction.", "message_mismatch");
  }

  assertAllowlisted(prepared.kind, signed);
  await assertRequiredSignatures(session, prepared.kind, prepared.mint, signed);

  const signatureBytes = signed.signature;
  if (!signatureBytes) {
    throw new ChainError(400, "Signed transaction is missing the fee payer signature.", "missing_signature");
  }
  const signature = bs58.encode(signatureBytes);

  await markPreparedSubmitted(prepared.id, signature);
  await insertChainTx({
    id: randomUUID(),
    wallet: session.wallet,
    kind: prepared.kind,
    coinId: prepared.coin_id,
    mint: prepared.mint,
    signature,
    status: "pending",
    messageHash: prepared.message_hash,
    blockhash: prepared.blockhash,
    lastValidBlockHeight: Number(prepared.last_valid_block_height),
    expected: parseJson<Record<string, unknown>>(prepared.expected),
  });

  try {
    await connection.sendRawTransaction(signed.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
  } catch {
    // Keep the pending signature. The client can resubmit the same signed bytes.
  }

  return { signature, status: "pending", preparedId };
}

async function rebroadcastIfNeeded(
  connection: Awaited<ReturnType<typeof getDevnetClient>>["connection"],
  signature: string,
  signedBase64: string,
  preparedMessageBase64: string,
): Promise<void> {
  const status = await connection.getSignatureStatuses([signature]);
  if (status.value[0]) {
    return;
  }
  try {
    const signed = Transaction.from(Buffer.from(signedBase64, "base64"));
    if (!signed.serializeMessage().equals(Buffer.from(preparedMessageBase64, "base64"))) {
      return;
    }
    await connection.sendRawTransaction(signed.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
  } catch {
    // Idempotent retry: leave the original pending signature in place.
  }
}

function assertAllowlisted(kind: TransactionKind, tx: Transaction): void {
  const allowed = ALLOWED_PROGRAMS[kind];
  if (!allowed) {
    throw new ChainError(400, "Unsupported transaction kind.", "invalid_kind");
  }
  for (const instruction of tx.instructions) {
    if (!allowed.has(instruction.programId.toBase58())) {
      throw new ChainError(400, "Signed transaction includes a program that is not allowed.", "program_not_allowed");
    }
  }
}

async function assertRequiredSignatures(
  session: SessionWallet,
  kind: TransactionKind,
  mint: string | null,
  tx: Transaction,
): Promise<void> {
  if (!tx.verifySignatures(true)) {
    throw new ChainError(400, "Signed transaction is missing a required signature.", "missing_signature");
  }
  const treasury = await getTreasuryAddress();
  const signerKeys = tx.signatures
    .filter((entry) => entry.signature)
    .map((entry) => entry.publicKey.toBase58());
  if (signerKeys.includes(treasury)) {
    throw new ChainError(400, "The treasury key cannot sign student transactions.", "treasury_signer");
  }
  if (!signerKeys.includes(session.wallet)) {
    throw new ChainError(400, "The session wallet must sign this transaction.", "missing_signature");
  }
  if (kind === "launch") {
    if (!mint || !signerKeys.includes(mint)) {
      throw new ChainError(400, "Launch must be signed by the mint keypair in the browser.", "missing_signature");
    }
  }
}

function swapPrograms(): Set<string> {
  return new Set([
    DYNAMIC_BONDING_CURVE_PROGRAM_ID.toBase58(),
    SystemProgram.programId.toBase58(),
    TOKEN_PROGRAM_ID.toBase58(),
    ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(),
    ComputeBudgetProgram.programId.toBase58(),
  ]);
}
