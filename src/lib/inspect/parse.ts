import "server-only";

import type { TransactionKind } from "@/lib/contract";
import { TOKEN_DECIMALS } from "@/lib/contract";
import { shorten } from "@/lib/inspect/bytes";
import {
  absBigInt,
  formatSolLamports,
  formatTokenAmount,
  signedDisplay,
} from "@/lib/inspect/format";
import {
  DBC_POOL_AUTHORITY,
  DBC_PROGRAM_ID,
  METADATA_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  WRAPPED_SOL_MINT,
} from "@/lib/inspect/ids";
import { displayLabel, labelAddress, personLabel } from "@/lib/inspect/labels";
import {
  accountLinks,
  explorerTxUrl,
  solscanTxUrl,
} from "@/lib/inspect/links";
import type {
  BalanceChange,
  DiagramArrow,
  InspectorActor,
  InspectorCosts,
  InspectorPayload,
  InspectorStatus,
  InspectorStep,
  LabelContext,
} from "@/lib/inspect/types";

type RawKey = {
  pubkey: string;
  signer: boolean;
  writable: boolean;
};

type RawIx = {
  programId: string;
  program?: string;
  parsedType?: string;
  info?: Record<string, unknown>;
  accounts: string[];
};

export type RawParsedTransaction = {
  slot: number | null;
  blockTime: number | null;
  signature: string;
  signatures: string[];
  recentBlockhash: string;
  accountKeys: RawKey[];
  instructions: RawIx[];
  innerInstructions: { index: number; instructions: RawIx[] }[];
  err: unknown;
  fee: string;
  preBalances: string[];
  postBalances: string[];
  preTokenBalances: RawTokenBalance[];
  postTokenBalances: RawTokenBalance[];
  logMessages: string[];
  computeUnitsConsumed: number | null;
  raw: unknown;
};

type RawTokenBalance = {
  accountIndex: number;
  mint: string;
  owner?: string;
  amount: string;
  decimals: number;
};

type TokenLedgerRow = {
  owner: string;
  mint: string;
  account: string;
  before: bigint;
  after: bigint;
  decimals: number;
  created: boolean;
  closed: boolean;
};

function asString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "toBase58" in value && typeof value.toBase58 === "function") {
    return (value as { toBase58: () => string }).toBase58();
  }
  if (value && typeof value === "object" && "toString" in value) {
    return String(value);
  }
  return "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function readIx(ix: unknown): RawIx {
  const row = asRecord(ix) ?? {};
  const parsed = row.parsed;
  const parsedRecord = asRecord(parsed);
  const accountsRaw = Array.isArray(row.accounts) ? row.accounts : [];
  return {
    programId: asString(row.programId),
    program: typeof row.program === "string" ? row.program : undefined,
    parsedType: parsedRecord && typeof parsedRecord.type === "string" ? parsedRecord.type : undefined,
    info: parsedRecord ? asRecord(parsedRecord.info) ?? undefined : undefined,
    accounts: accountsRaw.map(asString).filter(Boolean),
  };
}

export function normalizeParsedTransaction(
  signature: string,
  tx: unknown,
): RawParsedTransaction | null {
  const root = asRecord(tx);
  if (!root) return null;
  const transaction = asRecord(root.transaction);
  const message = transaction ? asRecord(transaction.message) : null;
  const meta = asRecord(root.meta);
  if (!transaction || !message || !meta) return null;

  const accountKeys = (Array.isArray(message.accountKeys) ? message.accountKeys : []).map((key) => {
    if (typeof key === "string") {
      return { pubkey: key, signer: false, writable: false };
    }
    const row = asRecord(key) ?? {};
    return {
      pubkey: asString(row.pubkey ?? key),
      signer: Boolean(row.signer),
      writable: Boolean(row.writable),
    };
  });

  const tokenRows = (rows: unknown): RawTokenBalance[] => {
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => {
      const item = asRecord(row) ?? {};
      const ui = asRecord(item.uiTokenAmount) ?? {};
      return {
        accountIndex: Number(item.accountIndex ?? 0),
        mint: asString(item.mint),
        owner: item.owner ? asString(item.owner) : undefined,
        amount: asString(ui.amount ?? "0"),
        decimals: Number(ui.decimals ?? 0),
      };
    });
  };

  const signatures = (Array.isArray(transaction.signatures) ? transaction.signatures : []).map(asString);

  return {
    slot: typeof root.slot === "number" ? root.slot : null,
    blockTime: typeof root.blockTime === "number" ? root.blockTime : null,
    signature: signatures[0] || signature,
    signatures,
    recentBlockhash: asString(message.recentBlockhash),
    accountKeys,
    instructions: (Array.isArray(message.instructions) ? message.instructions : []).map(readIx),
    innerInstructions: (Array.isArray(meta.innerInstructions) ? meta.innerInstructions : []).map((group) => {
      const item = asRecord(group) ?? {};
      return {
        index: Number(item.index ?? 0),
        instructions: (Array.isArray(item.instructions) ? item.instructions : []).map(readIx),
      };
    }),
    err: meta.err ?? null,
    fee: String(meta.fee ?? 0),
    preBalances: (Array.isArray(meta.preBalances) ? meta.preBalances : []).map((n) => String(n)),
    postBalances: (Array.isArray(meta.postBalances) ? meta.postBalances : []).map((n) => String(n)),
    preTokenBalances: tokenRows(meta.preTokenBalances),
    postTokenBalances: tokenRows(meta.postTokenBalances),
    logMessages: Array.isArray(meta.logMessages) ? meta.logMessages.map(String) : [],
    computeUnitsConsumed:
      typeof meta.computeUnitsConsumed === "number" ? meta.computeUnitsConsumed : null,
    raw: JSON.parse(JSON.stringify(tx)),
  };
}

function logInstructionNames(logs: string[]): string[] {
  return logs
    .map((line) => {
      const match = line.match(/Instruction: ([A-Za-z0-9_]+)/);
      return match?.[1] ?? null;
    })
    .filter((name): name is string => Boolean(name));
}

function allInstructions(tx: RawParsedTransaction): RawIx[] {
  return [...tx.instructions, ...tx.innerInstructions.flatMap((group) => group.instructions)];
}

function inferPoolAccounts(tx: RawParsedTransaction, context: LabelContext): LabelContext {
  const next = { ...context };
  for (const ix of allInstructions(tx)) {
    if (ix.programId !== DBC_PROGRAM_ID || ix.accounts.length < 8) continue;
    const logs = logInstructionNames(tx.logMessages);
    const launch = logs.includes("InitializeVirtualPoolWithSplToken") || context.kind === "launch";
    if (launch && ix.accounts.length >= 8) {
      next.pool ??= ix.accounts[5];
      next.baseVault ??= ix.accounts[6];
      next.quoteVault ??= ix.accounts[7];
      next.mint ??= ix.accounts[3];
    } else if (ix.accounts.length >= 9) {
      next.pool ??= ix.accounts[2];
      next.baseVault ??= ix.accounts[5];
      next.quoteVault ??= ix.accounts[6];
      next.mint ??= ix.accounts[7];
    }
  }
  if (!next.mint) {
    const coinMint = [...tx.preTokenBalances, ...tx.postTokenBalances]
      .map((row) => row.mint)
      .find((mint) => mint && mint !== WRAPPED_SOL_MINT);
    if (coinMint) next.mint = coinMint;
  }
  return next;
}

function resolveTokenOwner(
  row: RawTokenBalance,
  tx: RawParsedTransaction,
): string | undefined {
  if (row.owner) return row.owner;
  const account = tx.accountKeys[row.accountIndex]?.pubkey;
  if (!account) return undefined;
  for (const ix of allInstructions(tx)) {
    const info = ix.info;
    if (!info) continue;
    if (asString(info.account) === account && info.owner) return asString(info.owner);
    if (asString(info.wallet) && asString(info.account) === account) return asString(info.wallet);
  }
  return undefined;
}

function tokenLedger(tx: RawParsedTransaction): TokenLedgerRow[] {
  const byAccount = new Map<string, TokenLedgerRow>();

  const upsert = (row: RawTokenBalance, side: "pre" | "post") => {
    const account = tx.accountKeys[row.accountIndex]?.pubkey;
    if (!account) return;
    const owner = resolveTokenOwner(row, tx) ?? account;
    const current = byAccount.get(account) ?? {
      owner,
      mint: row.mint,
      account,
      before: BigInt(0),
      after: BigInt(0),
      decimals: row.decimals,
      created: false,
      closed: false,
    };
    current.owner = owner;
    current.decimals = row.decimals;
    if (side === "pre") current.before = BigInt(row.amount);
    if (side === "post") current.after = BigInt(row.amount);
    byAccount.set(account, current);
  };

  const preAccounts = new Set(tx.preTokenBalances.map((row) => tx.accountKeys[row.accountIndex]?.pubkey));
  const postAccounts = new Set(tx.postTokenBalances.map((row) => tx.accountKeys[row.accountIndex]?.pubkey));
  for (const row of tx.preTokenBalances) upsert(row, "pre");
  for (const row of tx.postTokenBalances) upsert(row, "post");
  for (const row of byAccount.values()) {
    const sawPre = preAccounts.has(row.account);
    const sawPost = postAccounts.has(row.account);
    row.created = !sawPre && sawPost;
    row.closed = sawPre && !sawPost;
    if (row.created) row.before = BigInt(0);
    if (row.closed) row.after = BigInt(0);
  }
  return [...byAccount.values()];
}

function nativeBalance(tx: RawParsedTransaction, address: string): { before: bigint; after: bigint } | null {
  const index = tx.accountKeys.findIndex((key) => key.pubkey === address);
  if (index < 0) return null;
  return {
    before: BigInt(tx.preBalances[index] ?? "0"),
    after: BigInt(tx.postBalances[index] ?? "0"),
  };
}

function aggregateOwnerMint(
  rows: TokenLedgerRow[],
  owner: string,
  mint: string,
): { before: bigint; after: bigint; decimals: number; created: boolean } {
  let before = BigInt(0);
  let after = BigInt(0);
  let decimals = mint === WRAPPED_SOL_MINT ? 9 : TOKEN_DECIMALS;
  let created = false;
  let seen = false;
  for (const row of rows) {
    if (row.owner !== owner || row.mint !== mint) continue;
    seen = true;
    before += row.before;
    after += row.after;
    decimals = row.decimals;
    created = created || row.created;
  }
  return { before, after, decimals, created: seen && created && before === BigInt(0) };
}

function inferKind(tx: RawParsedTransaction, context: LabelContext, ledger: TokenLedgerRow[]): TransactionKind | "unknown" {
  if (context.kind) return context.kind;
  const logs = logInstructionNames(tx.logMessages);
  if (logs.includes("InitializeVirtualPoolWithSplToken")) return "launch";
  const you = context.you ?? null;
  const mint = context.mint;
  if (logs.includes("Swap") || logs.includes("Swap2")) {
    if (you && mint) {
      const tokens = aggregateOwnerMint(ledger, you, mint);
      if (tokens.after > tokens.before) return "buy";
      if (tokens.after < tokens.before) return "sell";
    }
    return "buy";
  }
  const faucet = context.faucet;
  if (faucet && you) {
    const transfer = tx.instructions.find(
      (ix) => ix.programId === SYSTEM_PROGRAM_ID && ix.parsedType === "transfer",
    );
    if (
      transfer?.info &&
      asString(transfer.info.source) === faucet &&
      asString(transfer.info.destination) === you
    ) {
      return "fund";
    }
  }
  if (mint) {
    const moved = allInstructions(tx).some((ix) => {
      if (ix.programId !== TOKEN_PROGRAM_ID) return false;
      if (ix.parsedType !== "transfer" && ix.parsedType !== "transferChecked") return false;
      const infoMint = ix.info ? asString(ix.info.mint) : "";
      return !infoMint || infoMint === mint;
    });
    if (moved && !logs.includes("Swap") && !logs.includes("Swap2")) return "transfer";
  }
  return "unknown";
}

function titleFor(kind: TransactionKind | "unknown"): string {
  switch (kind) {
    case "fund":
      return "Got test SOL";
    case "launch":
      return "Launched coin";
    case "buy":
      return "Bought tokens";
    case "sell":
      return "Sold tokens";
    case "transfer":
      return "Sent tokens";
    case "claim-fees":
      return "Claimed creator fees";
    case "create-config":
      return "Created config";
    default:
      return "Transaction";
  }
}

function programLabel(programId: string): string {
  if (programId === SYSTEM_PROGRAM_ID) return "System Program";
  if (programId === TOKEN_PROGRAM_ID) return "Token Program";
  if (programId === DBC_PROGRAM_ID) return "Meteora DBC";
  if (programId === METADATA_PROGRAM_ID) return "Token metadata";
  if (programId === "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL") return "Associated Token";
  if (programId === "ComputeBudget111111111111111111111111111111") return "Compute Budget";
  if (programId === "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr" || programId === "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo") {
    return "Memo";
  }
  return programId;
}

function stepTitle(
  ix: RawIx,
  context: LabelContext,
  logs: string[],
  existedAccounts: Set<string>,
  nested = false,
): string {
  const info = ix.info ?? {};
  const type = ix.parsedType;
  if (ix.programId === DBC_PROGRAM_ID) {
    if (nested) return "Meteora DBC event";
    const names = logInstructionNames(logs);
    if (names.includes("InitializeVirtualPoolWithSplToken") || context.kind === "launch") {
      return "Create mint, metadata, and Meteora pool";
    }
    if (names.includes("Swap") || names.includes("Swap2") || context.kind === "buy" || context.kind === "sell") {
      return context.kind === "sell" ? "Sell tokens on the curve" : "Buy tokens on the curve";
    }
    return "Meteora DBC instruction";
  }
  if (ix.programId === METADATA_PROGRAM_ID) {
    return "Write token metadata";
  }
  if (type === "createAccount") {
    const created = asString(info.newAccount);
    if (created && created === context.mint) return "Create mint account";
    if (created && created === context.pool) return "Create pool account";
    if (created && created === context.baseVault) return "Create pool token vault";
    if (created && created === context.quoteVault) return "Create pool SOL vault";
    return `Create account ${shorten(created || "account")}`;
  }
  if (type === "initializeMint2" || type === "initializeMint") {
    return `Initialize mint, ${String(info.decimals ?? TOKEN_DECIMALS)} decimals`;
  }
  if (type === "initializeAccount3" || type === "initializeAccount") {
    const account = asString(info.account);
    if (account === context.baseVault) return "Initialize pool token vault";
    if (account === context.quoteVault) return "Initialize pool SOL vault";
    return "Initialize token account";
  }
  if (type === "mintTo" || type === "mintToChecked") {
    return "Mint full supply to the pool";
  }
  if (type === "setAuthority") {
    return info.newAuthority == null ? "Revoke mint authority" : "Set mint authority";
  }
  if (type === "create" || type === "createIdempotent") {
    const wallet = asString(info.wallet);
    const mint = asString(info.mint);
    const account = asString(info.account);
    const who = personLabel(wallet, context);
    const existed = account !== "" && existedAccounts.has(account);
    if (mint === WRAPPED_SOL_MINT) {
      if (existed) return who ? `${who} wrapped SOL account already exists` : "Wrapped SOL account already exists";
      return who ? `Create ${who} wrapped SOL account` : "Create wrapped SOL account";
    }
    if (existed) return who ? `${who} token account already exists` : "Token account already exists";
    return who ? `Create ${who} token account` : "Create token account";
  }
  if (type === "transfer" && ix.programId === SYSTEM_PROGRAM_ID) {
    const source = displayLabel(asString(info.source), context);
    const dest = displayLabel(asString(info.destination), context);
    return `Transfer ${formatSolLamports(String(info.lamports ?? "0"))} SOL from ${source} to ${dest}`;
  }
  if (type === "transfer" || type === "transferChecked") {
    const source = displayLabel(asString(info.source), context);
    const dest = displayLabel(asString(info.destination), context);
    const mint = asString(info.mint);
    const amount = asString((asRecord(info.tokenAmount)?.amount ?? info.amount) ?? "0");
    const decimals = Number(asRecord(info.tokenAmount)?.decimals ?? (mint === WRAPPED_SOL_MINT ? 9 : TOKEN_DECIMALS));
    const unit = mint === WRAPPED_SOL_MINT ? "wrapped SOL" : context.ticker || "tokens";
    return `Transfer ${formatTokenAmount(amount, decimals)} ${unit} from ${source} to ${dest}`;
  }
  if (type === "syncNative") return "Wrap SOL for the trade";
  if (type === "closeAccount") return "Close temporary wrapped SOL account";
  if (type === "allocate") return "Allocate metadata account";
  if (type === "assign") return "Assign metadata account";
  if (ix.programId === "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr" || ix.programId === "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo") {
    return "Memo";
  }
  if (ix.programId === "ComputeBudget111111111111111111111111111111") {
    return "Compute Budget";
  }
  if (type) return type;
  return `${programLabel(ix.programId)} instruction`;
}

function existingTokenAccounts(tx: RawParsedTransaction): Set<string> {
  const existed = new Set<string>();
  for (const row of tx.preTokenBalances) {
    const account = tx.accountKeys[row.accountIndex]?.pubkey;
    if (account) existed.add(account);
  }
  return existed;
}

function buildSteps(tx: RawParsedTransaction, context: LabelContext): InspectorStep[] {
  const existed = existingTokenAccounts(tx);
  return tx.instructions.map((ix, index) => {
    const children = tx.innerInstructions
      .filter((group) => group.index === index)
      .flatMap((group) => group.instructions)
      .map((child) => ({
        title: stepTitle(child, context, tx.logMessages, existed, true),
        programLabel: programLabel(child.programId),
        programId: child.programId,
        children: [],
      }));
    return {
      title: stepTitle(ix, context, tx.logMessages, existed),
      programLabel: programLabel(ix.programId),
      programId: ix.programId,
      children,
    };
  });
}

function createdAccountDeposits(tx: RawParsedTransaction): bigint {
  let total = BigInt(0);
  for (let i = 0; i < tx.accountKeys.length; i += 1) {
    const pre = BigInt(tx.preBalances[i] ?? "0");
    const post = BigInt(tx.postBalances[i] ?? "0");
    if (pre === BigInt(0) && post > BigInt(0)) {
      total += post;
    }
  }
  return total;
}

function recipientFromTransfer(tx: RawParsedTransaction, context: LabelContext): string | null {
  if (context.classmate) return context.classmate;
  const mint = context.mint;
  for (const ix of allInstructions(tx)) {
    if (ix.parsedType !== "transfer" && ix.parsedType !== "transferChecked") continue;
    if (ix.programId !== TOKEN_PROGRAM_ID) continue;
    const dest = asString(ix.info?.destination);
    const destOwner = [...tx.postTokenBalances, ...tx.preTokenBalances].find((row) => {
      const account = tx.accountKeys[row.accountIndex]?.pubkey;
      return account === dest;
    });
    const owner = destOwner ? resolveTokenOwner(destOwner, tx) : undefined;
    if (!owner || owner === context.you || owner === DBC_POOL_AUTHORITY) continue;
    if (mint && destOwner?.mint && destOwner.mint !== mint) continue;
    if (context.alex && owner === context.alex) return owner;
    if (context.sam && owner === context.sam) return owner;
    return owner;
  }
  return context.alex ?? context.sam ?? null;
}

function makeBalanceRow(
  label: string,
  address: string,
  asset: string,
  assetLabel: string,
  decimals: number,
  before: bigint,
  after: bigint,
): BalanceChange {
  const delta = after - before;
  const format = asset === "SOL" ? formatSolLamports : (value: string) => formatTokenAmount(value, decimals);
  return {
    label,
    address,
    asset,
    assetLabel,
    decimals,
    before: before.toString(),
    after: after.toString(),
    delta: delta.toString(),
    beforeDisplay: format(before.toString()),
    afterDisplay: format(after.toString()),
    deltaDisplay: signedDisplay(delta.toString(), format(delta.toString())),
  };
}

function summaries(
  kind: TransactionKind | "unknown",
  tx: RawParsedTransaction,
  context: LabelContext,
  ledger: TokenLedgerRow[],
  recipient: string | null,
): string[] {
  const ticker = context.ticker || "tokens";
  const you = context.you;
  const mint = context.mint;
  const failed = tx.err != null;
  if (failed) {
    return [
      "This transaction landed and failed. A network fee may still have been charged.",
      `Network fee: ${formatSolLamports(tx.fee)} SOL.`,
    ];
  }
  if (kind === "fund") {
    const received = you ? nativeBalance(tx, you) : null;
    const amount = received ? received.after - received.before : BigInt(0);
    if (amount > BigInt(0)) {
      return [`The test SOL faucet sent ${formatSolLamports(amount.toString())} devnet SOL to You.`];
    }
    return ["The test SOL faucet sent devnet SOL to You."];
  }
  if (kind === "launch") {
    return [
      "You created the mint and a Meteora pool. The full supply was minted into the pool. You do not hold spendable tokens yet.",
    ];
  }
  if (kind === "buy" && you && mint) {
    const tokens = aggregateOwnerMint(ledger, you, mint);
    const quote = context.quoteVault ? nativeBalance(tx, context.quoteVault) : null;
    const spent = quote ? absBigInt(quote.after - quote.before) : BigInt(0);
    return [
      `You paid ${formatSolLamports(spent.toString())} devnet SOL into the pool and received ${formatTokenAmount((tokens.after - tokens.before).toString(), tokens.decimals)} ${ticker}. Buying moves the price up the curve.`,
    ];
  }
  if (kind === "sell" && you && mint) {
    const tokens = aggregateOwnerMint(ledger, you, mint);
    const quote = context.quoteVault ? nativeBalance(tx, context.quoteVault) : null;
    const received = quote ? absBigInt(quote.after - quote.before) : BigInt(0);
    return [
      `You sold ${formatTokenAmount((tokens.before - tokens.after).toString(), tokens.decimals)} ${ticker} to the pool and received ${formatSolLamports(received.toString())} devnet SOL. Selling moves the price down the curve.`,
    ];
  }
  if (kind === "transfer" && you && mint && recipient) {
    const sent = aggregateOwnerMint(ledger, you, mint);
    const received = aggregateOwnerMint(ledger, recipient, mint);
    const who = personLabel(recipient, context) ?? "the recipient";
    const created = ledger.some((row) => row.owner === recipient && row.mint === mint && row.created);
    const moved = sent.before > sent.after ? sent.before - sent.after : received.after - received.before;
    const amount = formatTokenAmount(moved.toString(), sent.decimals || received.decimals);
    if (sent.before <= sent.after) {
      return [`This transaction moved ${amount} ${ticker} to ${who}.`];
    }
    if (created) {
      return [`You sent ${amount} ${ticker} to ${who} and paid to create ${who === "You" ? "the" : `${who}'s`} token account.`];
    }
    return [`You sent ${amount} ${ticker} to ${who}.`];
  }
  return ["This transaction was confirmed on Solana Devnet."];
}

function diagramFor(
  kind: TransactionKind | "unknown",
  tx: RawParsedTransaction,
  context: LabelContext,
  ledger: TokenLedgerRow[],
  recipient: string | null,
): DiagramArrow[] {
  const ticker = context.ticker || "tokens";
  const you = context.you;
  const mint = context.mint;
  const arrows: DiagramArrow[] = [];
  if (tx.err != null) return arrows;
  if (kind === "fund") {
    const received = you ? nativeBalance(tx, you) : null;
    const amount = received && received.after > received.before ? received.after - received.before : BigInt(0);
    arrows.push({
      fromLabel: "faucet",
      toLabel: "You",
      asset: "SOL",
      amount: amount.toString(),
      amountDisplay: `${formatSolLamports(amount.toString())} SOL`,
    });
  }
  if (kind === "launch") {
    const deposits = createdAccountDeposits(tx);
    arrows.push({
      fromLabel: "You",
      toLabel: "new accounts",
      asset: "SOL",
      amount: deposits.toString(),
      amountDisplay: `${formatSolLamports(deposits.toString())} SOL`,
    });
    const supply = context.baseVault
      ? ledger.find((row) => row.account === context.baseVault)
      : ledger.find((row) => row.mint === mint && row.owner === DBC_POOL_AUTHORITY);
    if (supply) {
      arrows.push({
        fromLabel: "Mint",
        toLabel: "pool",
        asset: mint || "tokens",
        amount: supply.after.toString(),
        amountDisplay: `${formatTokenAmount(supply.after.toString(), supply.decimals)} ${ticker}`,
      });
    }
  }
  if ((kind === "buy" || kind === "sell") && you && mint && context.quoteVault) {
    const quote = nativeBalance(tx, context.quoteVault);
    const tokens = aggregateOwnerMint(ledger, you, mint);
    const solAmount = quote ? absBigInt(quote.after - quote.before) : BigInt(0);
    const tokenAmount = absBigInt(tokens.after - tokens.before);
    if (kind === "buy") {
      arrows.push({
        fromLabel: "You",
        toLabel: "pool",
        asset: "SOL",
        amount: solAmount.toString(),
        amountDisplay: `${formatSolLamports(solAmount.toString())} SOL`,
      });
      arrows.push({
        fromLabel: "pool",
        toLabel: "You",
        asset: mint,
        amount: tokenAmount.toString(),
        amountDisplay: `${formatTokenAmount(tokenAmount.toString(), tokens.decimals)} ${ticker}`,
      });
    } else {
      arrows.push({
        fromLabel: "You",
        toLabel: "pool",
        asset: mint,
        amount: tokenAmount.toString(),
        amountDisplay: `${formatTokenAmount(tokenAmount.toString(), tokens.decimals)} ${ticker}`,
      });
      arrows.push({
        fromLabel: "pool",
        toLabel: "You",
        asset: "SOL",
        amount: solAmount.toString(),
        amountDisplay: `${formatSolLamports(solAmount.toString())} SOL`,
      });
    }
  }
  if (kind === "transfer" && you && mint && recipient) {
    const tokens = aggregateOwnerMint(ledger, you, mint);
    const amount = absBigInt(tokens.after - tokens.before);
    arrows.push({
      fromLabel: "You",
      toLabel: personLabel(recipient, context) ?? "recipient",
      asset: mint,
      amount: amount.toString(),
      amountDisplay: `${formatTokenAmount(amount.toString(), tokens.decimals)} ${ticker}`,
    });
  }
  return arrows;
}

function costsFor(
  kind: TransactionKind | "unknown",
  tx: RawParsedTransaction,
  context: LabelContext,
): InspectorCosts {
  const deposits = tx.err == null ? createdAccountDeposits(tx) : BigInt(0);
  const quote = context.quoteVault ? nativeBalance(tx, context.quoteVault) : null;
  const quoteDelta = quote ? quote.after - quote.before : BigInt(0);
  const items = [
    {
      label: "Network fee",
      lamports: tx.fee,
      display: `${formatSolLamports(tx.fee)} SOL`,
    },
  ];
  let buyLamports: string | undefined;
  let sellLamports: string | undefined;
  if (kind === "buy" && quoteDelta > BigInt(0)) {
    buyLamports = quoteDelta.toString();
    items.push({
      label: "Test SOL used to buy tokens",
      lamports: buyLamports,
      display: `${formatSolLamports(buyLamports)} SOL`,
    });
  }
  if (kind === "sell" && quoteDelta < BigInt(0)) {
    sellLamports = absBigInt(quoteDelta).toString();
    items.push({
      label: "Test SOL received from the pool",
      lamports: sellLamports,
      display: `${formatSolLamports(sellLamports)} SOL`,
    });
  }
  if (deposits > BigInt(0)) {
    items.push({
      label: "Deposit for a new account",
      lamports: deposits.toString(),
      display: `${formatSolLamports(deposits.toString())} SOL`,
    });
  }
  return {
    networkFeeLamports: tx.fee,
    buyLamports,
    sellLamports,
    accountDepositLamports: deposits.toString(),
    items,
  };
}

function collectActors(tx: RawParsedTransaction, context: LabelContext): InspectorActor[] {
  const seen = new Set<string>();
  const actors: InspectorActor[] = [];
  const consider = (address: string, tokenOwner?: string) => {
    if (!address || seen.has(address)) return;
    const resolved = labelAddress(address, context, tokenOwner);
    if (!resolved) return;
    seen.add(address);
    actors.push({ label: resolved.label, address, role: resolved.role });
  };
  for (const key of tx.accountKeys) consider(key.pubkey);
  for (const row of [...tx.preTokenBalances, ...tx.postTokenBalances]) {
    const account = tx.accountKeys[row.accountIndex]?.pubkey;
    if (account) consider(account, resolveTokenOwner(row, tx));
    if (row.owner) consider(row.owner);
  }
  return actors;
}

function statusOf(tx: RawParsedTransaction, stored?: InspectorStatus | null): InspectorStatus {
  if (tx.err != null) return "failed";
  if (stored === "expired") return "expired";
  return "confirmed";
}

export function inspectIndexing(signature: string, storedKind?: TransactionKind | null): InspectorPayload {
  return {
    kind: storedKind ?? "unknown",
    title: titleFor(storedKind ?? "unknown"),
    status: "indexing",
    signature,
    slot: null,
    blockTime: null,
    summary: ["This transaction is still indexing on Solana Devnet. The signature is already known."],
    actors: [],
    balanceChanges: [],
    diagram: [],
    steps: [],
    costs: {
      networkFeeLamports: "0",
      accountDepositLamports: "0",
      items: [],
    },
    advanced: {
      signers: [],
      feePayer: "",
      recentBlockhash: "",
      programIds: [],
      logs: [],
      computeUnitsConsumed: null,
      raw: null,
    },
    links: {
      explorerTx: explorerTxUrl(signature),
      solscanTx: solscanTxUrl(signature),
      accounts: [],
    },
    error: null,
  };
}

export function parseInspectedTransaction(
  tx: RawParsedTransaction,
  contextInput: LabelContext,
  storedStatus?: InspectorStatus | null,
): InspectorPayload {
  const context = inferPoolAccounts(tx, { ...contextInput });

  const ledger = tokenLedger(tx);
  const kind = inferKind(tx, context, ledger);
  context.kind = kind === "unknown" ? context.kind : kind;
  const recipient = kind === "transfer" ? recipientFromTransfer(tx, context) : null;
  if (recipient && recipient !== context.alex && recipient !== context.sam && !context.classmate) {
    context.classmate = recipient;
  }

  const ticker = context.ticker || "tokens";
  const mint = context.mint;
  const changes: BalanceChange[] = [];
  const failed = tx.err != null;

  const pushSol = (label: string, address: string | null | undefined) => {
    if (!address) return;
    const bal = nativeBalance(tx, address);
    if (!bal) return;
    if (failed && label !== "You" && label !== "faucet") return;
    changes.push(makeBalanceRow(label, address, "SOL", "SOL", 9, bal.before, bal.after));
  };

  pushSol("You", context.you);
  if (kind === "fund") pushSol("faucet", context.faucet);
  if (kind === "transfer" && recipient) {
    pushSol(personLabel(recipient, context) ?? "recipient", recipient);
  }
  if ((kind === "buy" || kind === "sell" || kind === "launch") && context.quoteVault) {
    const quote = nativeBalance(tx, context.quoteVault);
    if (quote) {
      changes.push(makeBalanceRow("pool", context.quoteVault, "SOL", "SOL", 9, quote.before, quote.after));
    }
  }

  const pushTokens = (label: string, owner: string | null | undefined) => {
    if (!owner || !mint) return;
    const agg = aggregateOwnerMint(ledger, owner, mint);
    if (agg.before === BigInt(0) && agg.after === BigInt(0) && kind !== "launch") return;
    changes.push(
      makeBalanceRow(label, owner, mint, ticker, agg.decimals, agg.before, agg.after),
    );
  };

  if (kind !== "fund") {
    pushTokens("You", context.you);
    if (kind === "transfer" && recipient) {
      pushTokens(personLabel(recipient, context) ?? "recipient", recipient);
    }
    if ((kind === "buy" || kind === "sell" || kind === "launch") && context.baseVault && mint) {
      const vault = ledger.find((row) => row.account === context.baseVault);
      if (vault) {
        changes.push(
          makeBalanceRow("pool", context.baseVault, mint, ticker, vault.decimals, vault.before, vault.after),
        );
      } else {
        pushTokens("pool", DBC_POOL_AUTHORITY);
      }
    }
  }

  const visible = changes.filter((row) => {
    if (row.delta !== "0") return true;
    return row.label === "You" || row.label === "pool" || row.label === "Alex" || row.label === "Sam" || row.label === "faucet";
  });

  const actors = collectActors(tx, context);
  const programIds = [...new Set(allInstructions(tx).map((ix) => ix.programId).filter(Boolean))];
  const signers = tx.accountKeys.filter((key) => key.signer).map((key) => key.pubkey);
  const feePayer = tx.accountKeys[0]?.pubkey ?? "";

  const linkAccounts = actors.map((actor) => ({
    label: actor.label,
    address: actor.address,
    ...accountLinks(actor.address, actor.role === "mint"),
  }));

  return {
    kind,
    title: titleFor(kind),
    status: statusOf(tx, storedStatus),
    signature: tx.signature,
    slot: tx.slot,
    blockTime: tx.blockTime,
    summary: summaries(kind, tx, context, ledger, recipient),
    actors,
    balanceChanges: visible,
    diagram: diagramFor(kind, tx, context, ledger, recipient),
    steps: buildSteps(tx, context),
    costs: costsFor(kind, tx, context),
    advanced: {
      signers,
      feePayer,
      recentBlockhash: tx.recentBlockhash,
      programIds,
      logs: tx.logMessages,
      computeUnitsConsumed: tx.computeUnitsConsumed,
      raw: tx.raw,
    },
    links: {
      explorerTx: explorerTxUrl(tx.signature),
      solscanTx: solscanTxUrl(tx.signature),
      accounts: linkAccounts,
    },
    error: tx.err == null ? null : "Transaction failed",
  };
}
