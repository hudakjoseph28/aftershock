import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { asDecimal, asNumber } from "@/lib/market-tape/numbers";
import { WRAPPED_SOL_MINT } from "@/lib/live-token/constants";
import type { SolTransfer } from "./types";
import type { HeliusEnhancedTx } from "./helius";

interface ParsedIx {
  program?: string;
  programId?: string | { toBase58?: () => string };
  parsed?: {
    type?: string;
    info?: {
      source?: string;
      destination?: string;
      lamports?: number | string;
      authority?: string;
      mint?: string;
      tokenAmount?: { uiAmountString?: string | null };
      amount?: string;
    };
  };
}

interface ParsedTxLike {
  blockTime?: number | null;
  transaction?: {
    message?: {
      accountKeys?: Array<string | { pubkey?: { toBase58?: () => string } | string }>;
      instructions?: ParsedIx[];
    };
  };
  meta?: {
    innerInstructions?: Array<{ instructions?: ParsedIx[] }> | null;
    preBalances?: number[];
    postBalances?: number[];
    preTokenBalances?: Array<{
      owner?: string;
      mint: string;
      uiTokenAmount?: { uiAmountString?: string | null };
    }> | null;
    postTokenBalances?: Array<{
      owner?: string;
      mint: string;
      uiTokenAmount?: { uiAmountString?: string | null };
    }> | null;
  } | null;
}

function keyOf(
  value: string | { pubkey?: { toBase58?: () => string } | string } | undefined,
): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value.pubkey === "string") return value.pubkey;
  return value.pubkey?.toBase58?.() ?? null;
}

function programOf(ix: ParsedIx): string {
  if (typeof ix.programId === "string") return ix.programId;
  if (ix.programId?.toBase58) return ix.programId.toBase58();
  return ix.program ?? "";
}

function pushTransfer(
  out: SolTransfer[],
  seen: Set<string>,
  from: string | undefined,
  to: string | undefined,
  solAmount: number,
  txHash: string,
  timestampUnix: number,
): void {
  if (!from || !to || from === to) return;
  if (!Number.isFinite(solAmount) || solAmount < 0.001) return;
  const id = `${txHash}:${from}:${to}:${asDecimal(solAmount)}`;
  if (seen.has(id)) return;
  seen.add(id);
  out.push({
    from,
    to,
    solAmount: asDecimal(solAmount),
    txHash,
    timestampUnix,
  });
}

function walkInstructions(
  instructions: ParsedIx[] | undefined,
  out: SolTransfer[],
  seen: Set<string>,
  txHash: string,
  timestampUnix: number,
): void {
  for (const ix of instructions ?? []) {
    const parsed = ix.parsed;
    if (!parsed?.info) continue;
    const program = programOf(ix);
    if (
      (program === "system" || program === "11111111111111111111111111111111") &&
      (parsed.type === "transfer" || parsed.type === "transferWithSeed")
    ) {
      const lamports = Number(parsed.info.lamports ?? 0);
      pushTransfer(
        out,
        seen,
        parsed.info.source,
        parsed.info.destination,
        lamports / LAMPORTS_PER_SOL,
        txHash,
        timestampUnix,
      );
    }
    if (
      parsed.info.mint === WRAPPED_SOL_MINT &&
      (parsed.type === "transfer" || parsed.type === "transferChecked")
    ) {
      const ui =
        parsed.info.tokenAmount?.uiAmountString ??
        parsed.info.amount ??
        "0";
      pushTransfer(
        out,
        seen,
        parsed.info.source ?? parsed.info.authority,
        parsed.info.destination,
        asNumber(ui),
        txHash,
        timestampUnix,
      );
    }
  }
}

export function solTransfersFromParsedTx(
  tx: ParsedTxLike | null | undefined,
  txHash: string,
): SolTransfer[] {
  if (!tx) return [];
  const timestampUnix = tx.blockTime ?? 0;
  const out: SolTransfer[] = [];
  const seen = new Set<string>();
  walkInstructions(tx.transaction?.message?.instructions, out, seen, txHash, timestampUnix);
  for (const inner of tx.meta?.innerInstructions ?? []) {
    walkInstructions(inner.instructions, out, seen, txHash, timestampUnix);
  }
  if (out.length > 0) {
    return out;
  }

  const keys = (tx.transaction?.message?.accountKeys ?? [])
    .map((row) => keyOf(row))
    .filter((row): row is string => Boolean(row));
  const pre = tx.meta?.preBalances ?? [];
  const post = tx.meta?.postBalances ?? [];
  if (keys.length === 0 || pre.length !== keys.length || post.length !== keys.length) {
    return out;
  }
  const senders: Array<{ key: string; delta: number }> = [];
  const receivers: Array<{ key: string; delta: number }> = [];
  for (let i = 0; i < keys.length; i += 1) {
    const delta = ((post[i] ?? 0) - (pre[i] ?? 0)) / LAMPORTS_PER_SOL;
    if (delta <= -0.001) senders.push({ key: keys[i]!, delta });
    if (delta >= 0.001) receivers.push({ key: keys[i]!, delta });
  }
  senders.sort((a, b) => a.delta - b.delta);
  receivers.sort((a, b) => b.delta - a.delta);
  const sender = senders[0];
  if (!sender) return out;
  for (const receiver of receivers) {
    pushTransfer(
      out,
      seen,
      sender.key,
      receiver.key,
      Math.min(-sender.delta, receiver.delta),
      txHash,
      timestampUnix,
    );
  }
  return out;
}

export function solTransfersFromHeliusTx(tx: HeliusEnhancedTx): SolTransfer[] {
  const txHash = tx.signature ?? "";
  const timestampUnix = tx.timestamp ?? 0;
  const out: SolTransfer[] = [];
  const seen = new Set<string>();
  for (const row of tx.nativeTransfers ?? []) {
    const lamports = Number(row.amount ?? 0);
    pushTransfer(
      out,
      seen,
      row.fromUserAccount,
      row.toUserAccount,
      lamports / LAMPORTS_PER_SOL,
      txHash,
      timestampUnix,
    );
  }
  return out;
}

export function outgoingTransfers(
  transfers: SolTransfer[],
  wallet: string,
  afterUnix: number,
): SolTransfer[] {
  return transfers
    .filter(
      (row) =>
        row.from === wallet &&
        row.to !== wallet &&
        row.timestampUnix >= afterUnix &&
        asNumber(row.solAmount) >= 0.001,
    )
    .sort((a, b) => a.timestampUnix - b.timestampUnix);
}
