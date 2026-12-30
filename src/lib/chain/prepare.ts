import "server-only";

import { randomUUID } from "node:crypto";
import {
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
  TokenAccountNotFoundError,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import {
  PACKET_DATA_SIZE,
  PublicKey,
  Transaction,
  VersionedTransaction,
  type Connection,
} from "@solana/web3.js";
import {
  SwapMode,
  deriveDbcPoolAddress,
  type DynamicBondingCurveClient,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { TOKEN_DECIMALS, type PreparedTransaction, type PreparedTransactionPreview } from "@/lib/contract";
import { bnFromBigInt } from "@/lib/chain/amounts";
import { getDevnetClient } from "@/lib/chain/client";
import { requireSharedConfig } from "@/lib/chain/configs";
import { ChainError } from "@/lib/chain/errors";
import { metadataUri } from "@/lib/chain/origin";
import { quoteLiveSwap } from "@/lib/chain/quote";
import type { SessionWallet } from "@/lib/chain/session";
import {
  countCreatorLaunches,
  getCoinByMint,
  insertCoin,
  insertPrepared,
} from "@/lib/chain/store";
import {
  asRecord,
  optionalString,
  parseArtwork,
  parseBaseUnits,
  parseDescription,
  parseKind,
  parseName,
  parsePresetId,
  parsePublicKey,
  parseSlippageBps,
  parseSymbol,
  rejectSecretMaterial,
  requireString,
} from "@/lib/chain/validate";
import { hashMessage } from "@/lib/chain/amounts";

const PREPARE_TTL_MS = 60_000;
const MAX_LAUNCHES_PER_WALLET = 2;

export type PreparedResponse = PreparedTransaction & {
  requiredSigners: string[];
  coinId: string | null;
  mint: string | null;
  pool: string | null;
};

export async function prepareTransaction(
  session: SessionWallet,
  body: unknown,
): Promise<PreparedResponse> {
  rejectSecretMaterial(body);
  const input = asRecord(body);
  if (typeof input.wallet === "string" && input.wallet !== session.wallet) {
    throw new ChainError(403, "The session wallet is the only actor for this request.", "forbidden");
  }
  const kind = parseKind(requireString(input, "kind"));
  const { connection, client } = await getDevnetClient();

  if (kind === "launch") {
    return prepareLaunch(session, client, connection, input);
  }
  if (kind === "buy" || kind === "sell") {
    return prepareSwap(session, client, connection, input, kind);
  }
  return prepareTransfer(session, connection, input);
}

async function prepareLaunch(
  session: SessionWallet,
  client: DynamicBondingCurveClient,
  connection: Connection,
  input: Record<string, unknown>,
): Promise<PreparedResponse> {
  const mint = parsePublicKey(requireString(input, "mint"), "mint");
  if (mint.equals(session.publicKey) || mint.equals(PublicKey.default) || mint.equals(NATIVE_MINT)) {
    throw new ChainError(400, "Mint must be a fresh public key generated in the browser.", "invalid_mint");
  }
  const existingMint = await connection.getAccountInfo(mint, "confirmed");
  if (existingMint) {
    throw new ChainError(409, "That mint already exists on devnet. Generate a new mint keypair.", "mint_exists");
  }
  if (await getCoinByMint(mint.toBase58())) {
    throw new ChainError(409, "That mint is already recorded. Generate a new mint keypair.", "mint_exists");
  }
  if ((await countCreatorLaunches(session.wallet)) >= MAX_LAUNCHES_PER_WALLET) {
    throw new ChainError(409, "This wallet already has two launches.", "launch_limit");
  }

  const name = parseName(requireString(input, "name"));
  const symbol = parseSymbol(requireString(input, "symbol"));
  const description = parseDescription(optionalString(input, "description"));
  const artworkPreset = parseArtwork(requireString(input, "artworkPreset"));
  const presetId = parsePresetId(requireString(input, "presetId"));
  const { address: config } = await requireSharedConfig(client, presetId);

  const coinId = randomUUID();
  const uri = metadataUri(coinId);
  if (new TextEncoder().encode(uri).length > 200) {
    throw new ChainError(500, "Metadata URI is too long for a launch transaction.", "uri_too_long");
  }

  const pool = deriveDbcPoolAddress(NATIVE_MINT, mint, config);
  const tx = await client.creator.createPool({
    baseMint: mint,
    config,
    name,
    symbol,
    uri,
    payer: session.publicKey,
    poolCreator: session.publicKey,
  });

  await insertCoin({
    id: coinId,
    mint: mint.toBase58(),
    pool: pool.toBase58(),
    config: config.toBase58(),
    creator: session.wallet,
    name,
    symbol,
    description,
    artwork_preset: artworkPreset,
    preset_id: presetId,
    status: "pending",
  });

  const preview: PreparedTransactionPreview = {
    title: "Launch coin",
    summary: `${name} (${symbol}) will be created on Solana devnet. The pool holds the initial supply.`,
  };

  return finalizePrepared({
    connection,
    session,
    kind: "launch",
    tx,
    preview,
    coinId,
    mint: mint.toBase58(),
    pool: pool.toBase58(),
    requiredSigners: [session.wallet, mint.toBase58()],
    expected: {
      mint: mint.toBase58(),
      pool: pool.toBase58(),
      config: config.toBase58(),
      name,
      symbol,
      uri,
    },
    simulate: false,
  });
}

async function prepareSwap(
  session: SessionWallet,
  client: DynamicBondingCurveClient,
  connection: Connection,
  input: Record<string, unknown>,
  kind: "buy" | "sell",
): Promise<PreparedResponse> {
  const mint = parsePublicKey(requireString(input, "mint"), "mint");
  const amountIn = parseBaseUnits(input.amountIn, "amountIn");
  const slippageBps = parseSlippageBps(input.slippageBps);
  const swapBaseForQuote = kind === "sell";
  const quote = await quoteLiveSwap({
    connection,
    client,
    mint,
    swapBaseForQuote,
    amountIn,
    slippageBps,
  });

  if (kind === "sell") {
    await assertTokenBalance(connection, mint, session.publicKey, amountIn);
  }

  const tx = await client.pool.swap2({
    owner: session.publicKey,
    payer: session.publicKey,
    pool: new PublicKey(quote.pool),
    swapBaseForQuote,
    swapMode: SwapMode.ExactIn,
    amountIn: bnFromBigInt(amountIn),
    minimumAmountOut: bnFromBigInt(BigInt(quote.minimumAmountOut)),
    referralTokenAccount: null,
  });

  const coin = await getCoinByMint(mint.toBase58());
  const preview: PreparedTransactionPreview = {
    title: kind === "buy" ? "Buy tokens" : "Sell tokens",
    summary:
      kind === "buy"
        ? "Pay devnet SOL into the pool and receive tokens."
        : "Sell tokens back to the pool for devnet SOL.",
    amountIn: quote.amountIn,
    amountOut: quote.amountOut,
    minimumAmountOut: quote.minimumAmountOut,
  };

  return finalizePrepared({
    connection,
    session,
    kind,
    tx,
    preview,
    coinId: coin?.id ?? null,
    mint: mint.toBase58(),
    pool: quote.pool,
    requiredSigners: [session.wallet],
    expected: {
      mint: mint.toBase58(),
      pool: quote.pool,
      amountIn: quote.amountIn,
      minimumAmountOut: quote.minimumAmountOut,
      swapBaseForQuote,
    },
    simulate: true,
  });
}

async function prepareTransfer(
  session: SessionWallet,
  connection: Connection,
  input: Record<string, unknown>,
): Promise<PreparedResponse> {
  const mint = parsePublicKey(requireString(input, "mint"), "mint");
  const recipient = parsePublicKey(requireString(input, "recipient"), "recipient");
  const amount = parseBaseUnits(input.amount, "amount");

  if (recipient.equals(session.publicKey)) {
    throw new ChainError(400, "Recipient cannot be the sender.", "invalid_recipient");
  }
  if (recipient.equals(mint) || recipient.equals(PublicKey.default) || recipient.equals(NATIVE_MINT)) {
    throw new ChainError(400, "Recipient is not a valid wallet address.", "invalid_recipient");
  }
  if (!PublicKey.isOnCurve(recipient.toBytes())) {
    throw new ChainError(400, "Recipient is not a valid wallet address.", "invalid_recipient");
  }

  const mintInfo = await getMint(connection, mint, "confirmed", TOKEN_PROGRAM_ID).catch(() => {
    throw new ChainError(404, "This mint is not a standard SPL token on devnet.", "mint_missing");
  });
  if (mintInfo.decimals !== TOKEN_DECIMALS) {
    throw new ChainError(400, "This token does not use the expected 6 decimals.", "invalid_mint");
  }

  await assertTokenBalance(connection, mint, session.publicKey, amount);

  const source = getAssociatedTokenAddressSync(mint, session.publicKey);
  const destination = getAssociatedTokenAddressSync(mint, recipient);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(
      session.publicKey,
      destination,
      recipient,
      mint,
      TOKEN_PROGRAM_ID,
    ),
    createTransferCheckedInstruction(
      source,
      mint,
      destination,
      session.publicKey,
      amount,
      TOKEN_DECIMALS,
      [],
      TOKEN_PROGRAM_ID,
    ),
  );

  const coin = await getCoinByMint(mint.toBase58());
  const preview: PreparedTransactionPreview = {
    title: "Send tokens",
    summary: "Create the recipient token account if needed, then transfer tokens.",
    amountIn: amount.toString(10),
  };

  return finalizePrepared({
    connection,
    session,
    kind: "transfer",
    tx,
    preview,
    coinId: coin?.id ?? null,
    mint: mint.toBase58(),
    pool: coin?.pool ?? null,
    requiredSigners: [session.wallet],
    expected: {
      mint: mint.toBase58(),
      recipient: recipient.toBase58(),
      amount: amount.toString(10),
    },
    simulate: true,
  });
}

async function finalizePrepared(params: {
  connection: Connection;
  session: SessionWallet;
  kind: PreparedTransaction["kind"];
  tx: Transaction;
  preview: PreparedTransactionPreview;
  coinId: string | null;
  mint: string | null;
  pool: string | null;
  requiredSigners: string[];
  expected: Record<string, unknown>;
  simulate: boolean;
}): Promise<PreparedResponse> {
  const latest = await params.connection.getLatestBlockhash("confirmed");
  params.tx.feePayer = params.session.publicKey;
  params.tx.recentBlockhash = latest.blockhash;
  params.tx.lastValidBlockHeight = latest.lastValidBlockHeight;

  if (params.tx.feePayer && !params.tx.feePayer.equals(params.session.publicKey)) {
    throw new ChainError(500, "Prepared transaction fee payer is invalid.", "prepare_failed");
  }

  const unsigned = params.tx.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  });
  if (unsigned.length > PACKET_DATA_SIZE) {
    throw new ChainError(400, "Prepared transaction is too large.", "tx_too_large");
  }

  if (params.simulate) {
    const simulation = await params.connection.simulateTransaction(
      new VersionedTransaction(params.tx.compileMessage()),
      {
        sigVerify: false,
        commitment: "confirmed",
      },
    );
    if (simulation.value.err) {
      throw new ChainError(400, "Transaction simulation failed. Refresh and try again.", "simulation_failed");
    }
  }

  const message = params.tx.serializeMessage();
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + PREPARE_TTL_MS).toISOString();
  const transactionBase64 = unsigned.toString("base64");

  await insertPrepared({
    id,
    kind: params.kind,
    wallet: params.session.wallet,
    feePayer: params.session.wallet,
    coinId: params.coinId,
    mint: params.mint,
    messageBase64: message.toString("base64"),
    messageHash: hashMessage(message),
    transactionBase64,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
    preview: params.preview,
    expected: params.expected,
    expiresAt,
  });

  return {
    id,
    kind: params.kind,
    wallet: params.session.wallet,
    feePayer: params.session.wallet,
    transactionBase64,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
    expiresAt,
    preview: params.preview,
    requiredSigners: params.requiredSigners,
    coinId: params.coinId,
    mint: params.mint,
    pool: params.pool,
  };
}

async function assertTokenBalance(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
): Promise<void> {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try {
    const account = await getAccount(connection, ata, "confirmed", TOKEN_PROGRAM_ID);
    if (account.amount < amount) {
      throw new ChainError(400, "Token balance is too low for this amount.", "insufficient_tokens");
    }
  } catch (error) {
    if (error instanceof ChainError) {
      throw error;
    }
    if (error instanceof TokenAccountNotFoundError) {
      throw new ChainError(400, "This wallet has no token account for that mint.", "insufficient_tokens");
    }
    throw new ChainError(400, "Token balance could not be read.", "balance_unavailable");
  }
}
