import "server-only";

import type { TransactionKind } from "@/lib/contract";
import { assertDevnet, getConnection, getTreasuryAddress } from "@/lib/treasury";
import { isAddress, isSignature } from "@/lib/inspect/bytes";
import { DBC_PROGRAM_ID } from "@/lib/inspect/ids";
import {
  inspectIndexing,
  normalizeParsedTransaction,
  parseInspectedTransaction,
} from "@/lib/inspect/parse";
import { readSessionWallet } from "@/lib/inspect/session";
import {
  findHistoryBySignature,
  loadLabelContext,
  readCachedTransaction,
  updateHistoryStatus,
  writeCachedTransaction,
} from "@/lib/inspect/store";
import type { InspectorPayload, LabelContext } from "@/lib/inspect/types";

const RETRY_MS = [0, 400, 800, 1600, 2400];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchParsed(signature: string): Promise<unknown | null> {
  const cached = await readCachedTransaction(signature);
  if (cached) return cached;
  const connection = getConnection();
  await assertDevnet(connection);
  for (const wait of RETRY_MS) {
    if (wait > 0) await sleep(wait);
    const parsed = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (parsed?.meta) {
      const raw = JSON.parse(JSON.stringify(parsed));
      if (parsed.meta.err == null) {
        await writeCachedTransaction(signature, raw, "confirmed");
      }
      return raw;
    }
  }
  return null;
}

function inferYou(
  tx: NonNullable<ReturnType<typeof normalizeParsedTransaction>>,
  context: LabelContext,
): string | null {
  const feePayer = tx.accountKeys[0]?.pubkey ?? null;
  if (context.faucet && feePayer === context.faucet) {
    const destination = tx.instructions.find((ix) => ix.parsedType === "transfer")?.info?.destination;
    return typeof destination === "string" ? destination : null;
  }
  const programs = [
    ...tx.instructions.map((ix) => ix.programId),
    ...tx.innerInstructions.flatMap((group) => group.instructions.map((ix) => ix.programId)),
  ];
  const tokenSend =
    (context.kind === "transfer" || !programs.includes(DBC_PROGRAM_ID)) &&
    [...tx.instructions, ...tx.innerInstructions.flatMap((group) => group.instructions)].some(
      (ix) => ix.parsedType === "transfer" || ix.parsedType === "transferChecked",
    );
  if (tokenSend) {
    const mint = context.mint;
    const owners = new Map<string, { before: bigint; after: bigint }>();
    for (const row of tx.preTokenBalances) {
      if (mint && row.mint !== mint) continue;
      if (!row.owner) continue;
      const current = owners.get(row.owner) ?? { before: BigInt(0), after: BigInt(0) };
      current.before += BigInt(row.amount);
      owners.set(row.owner, current);
    }
    for (const row of tx.postTokenBalances) {
      if (mint && row.mint !== mint) continue;
      if (!row.owner) continue;
      const current = owners.get(row.owner) ?? { before: BigInt(0), after: BigInt(0) };
      current.after += BigInt(row.amount);
      owners.set(row.owner, current);
    }
    for (const [owner, amounts] of owners) {
      if (amounts.after < amounts.before) return owner;
    }
  }
  if (feePayer && feePayer !== context.faucet) return feePayer;
  return feePayer;
}

function applyQueryLabels(context: LabelContext, url: URL, sessionWallet: string | null): LabelContext {
  const next = { ...context };
  const wallet = url.searchParams.get("wallet")?.trim() ?? "";
  const alex = url.searchParams.get("alex")?.trim() ?? "";
  const sam = url.searchParams.get("sam")?.trim() ?? "";
  const classmate = url.searchParams.get("classmate")?.trim() ?? "";
  const mint = url.searchParams.get("mint")?.trim() ?? "";
  const ticker = url.searchParams.get("ticker")?.trim() ?? "";
  if (!sessionWallet && isAddress(wallet)) next.you = wallet;
  if (!next.alex && isAddress(alex)) next.alex = alex;
  if (!next.sam && isAddress(sam)) next.sam = sam;
  if (!next.classmate && isAddress(classmate)) next.classmate = classmate;
  if (isAddress(mint)) next.mint = mint;
  if (ticker !== "" && ticker.length <= 8) next.ticker = ticker.toUpperCase();
  return next;
}

export async function inspectSignature(
  signature: string,
  requestUrl: string,
): Promise<InspectorPayload> {
  if (!isSignature(signature)) {
    throw new Error("invalid signature");
  }
  const url = new URL(requestUrl);
  const sessionWallet = await readSessionWallet();
  const stored = await findHistoryBySignature(signature);
  if (stored && sessionWallet && stored.wallet !== sessionWallet && stored.status === "pending") {
    throw new Error("not found");
  }

  const walletForLabels = sessionWallet ?? stored?.wallet ?? null;
  let context = await loadLabelContext(walletForLabels, stored?.mint ?? url.searchParams.get("mint"));
  context = applyQueryLabels(context, url, sessionWallet);
  const queryKind = url.searchParams.get("kind")?.trim() ?? "";
  if (stored?.kind) {
    context.kind = stored.kind as TransactionKind;
  } else if (
    queryKind === "fund" ||
    queryKind === "launch" ||
    queryKind === "buy" ||
    queryKind === "sell" ||
    queryKind === "transfer" ||
    queryKind === "claim-fees" ||
    queryKind === "create-config"
  ) {
    context.kind = queryKind;
  }
  if (stored?.mint) context.mint = stored.mint;

  try {
    context.faucet = await getTreasuryAddress();
  } catch {
    context.faucet = context.faucet ?? null;
  }

  const raw = await fetchParsed(signature);
  if (!raw) {
    return inspectIndexing(signature, context.kind ?? null);
  }
  const normalized = normalizeParsedTransaction(signature, raw);
  if (!normalized) {
    return inspectIndexing(signature, context.kind ?? null);
  }

  if (sessionWallet && stored && stored.wallet === sessionWallet) {
    const nextStatus = normalized.err == null ? "confirmed" : "failed";
    if (stored.status === "pending") {
      await updateHistoryStatus(sessionWallet, signature, nextStatus);
    }
  }

  if (!context.you) {
    context.you = inferYou(normalized, context);
  }

  return parseInspectedTransaction(normalized, context);
}
