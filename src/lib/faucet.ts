import "server-only";

import { createHmac } from "node:crypto";
import {
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { GRANT_LAMPORTS } from "@/lib/contract";
import { sql } from "@/lib/db";
import { getSessionSecret } from "@/lib/secrets";
import {
  assertDevnet,
  getConnection,
  getTreasuryKeypair,
} from "@/lib/treasury";

export const FAUCET_GRANT_LAMPORTS = GRANT_LAMPORTS;
export const FAUCET_RESERVE_LAMPORTS = 50_000_000;
export const FAUCET_FEE_BUFFER_LAMPORTS = 10_000;
export const PUBLIC_FAUCET_LINKS = [
  { label: "Solana Faucet", href: "https://faucet.solana.com" },
  { label: "QuickNode", href: "https://faucet.quicknode.com/solana/devnet" },
  { label: "Devnet Faucet", href: "https://devnetfaucet.org" },
] as const;

export type GrantStatus = "reserved" | "submitted" | "confirmed" | "failed";

export type FaucetGrant = {
  wallet: string;
  amountLamports: string;
  status: GrantStatus;
  signature: string | null;
};

export type FaucetAvailability = {
  enabled: boolean;
  available: boolean;
  reason:
    | "ready"
    | "disabled"
    | "treasury-empty"
    | "treasury-reserve"
    | "daily-cap"
    | "unavailable";
  message: string;
  grantLamports: string;
  fallbackLinks: typeof PUBLIC_FAUCET_LINKS;
};

type GrantRow = {
  wallet: string;
  amount_lamports: string | number;
  status: GrantStatus;
  signature: string | null;
  blockhash: string | null;
  last_valid_block_height: string | number | null;
  signed_tx: string | null;
};

const MAX_BODY_BYTES = 2048;

export function faucetEnabled(): boolean {
  const raw = process.env.FAUCET_ENABLED?.trim().toLowerCase() ?? "";
  if (raw === "") {
    return true;
  }
  return raw !== "false" && raw !== "0" && raw !== "off" && raw !== "no";
}

export function faucetDailyCap(): number {
  const parsed = Number.parseInt(process.env.FAUCET_DAILY_CAP?.trim() ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 50;
}

export function faucetIpHourlyCap(): number {
  const parsed = Number.parseInt(process.env.FAUCET_IP_HOURLY_CAP?.trim() ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 40;
}

export function assertSameOriginWrite(request: Request): void {
  const site = request.headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") {
    return;
  }
  if (site) {
    throw new FaucetError(403, "forbidden", "This request is not allowed.");
  }
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") {
    throw new FaucetError(403, "forbidden", "This request is not allowed.");
  }
}

export async function getFaucetAvailability(): Promise<FaucetAvailability> {
  const grantLamports = FAUCET_GRANT_LAMPORTS;
  const fallbackLinks = PUBLIC_FAUCET_LINKS;
  if (!faucetEnabled()) {
    return {
      enabled: false,
      available: false,
      reason: "disabled",
      message: "The test SOL faucet is turned off. Copy your address and use a public faucet if you need test SOL.",
      grantLamports,
      fallbackLinks,
    };
  }

  try {
    const connection = getConnection();
    await assertDevnet(connection);
    const treasury = await getTreasuryKeypair();
    const balance = await connection.getBalance(treasury.publicKey, "confirmed");
    if (balance <= 0) {
      return unavailable("treasury-empty", "The test SOL treasury is empty. Drydock cannot send a grant right now.");
    }
    if (balance < minTreasuryForGrant()) {
      return unavailable(
        "treasury-reserve",
        "The test SOL treasury cannot send a grant right now.",
      );
    }
    const used = await dailyGrantCount();
    if (used >= faucetDailyCap()) {
      return unavailable("daily-cap", "The test SOL faucet has reached today's grant limit.");
    }
    return {
      enabled: true,
      available: true,
      reason: "ready",
      message: "Claim 0.1 test SOL once for this wallet.",
      grantLamports,
      fallbackLinks,
    };
  } catch {
    return unavailable("unavailable", "The test SOL faucet is unavailable.");
  }
}

export async function getGrantForWallet(wallet: string): Promise<FaucetGrant | null> {
  const row = await readGrant(wallet);
  if (!row) {
    return null;
  }
  const reconciled = await reconcileGrant(row);
  return toGrant(reconciled);
}

export async function claimGrant(request: Request, wallet: string): Promise<{
  httpStatus: number;
  body: Record<string, unknown>;
}> {
  await assertDevnet(getConnection());
  const destination = normalizeWallet(wallet);
  if (!destination) {
    throw new FaucetError(401, "unauthorized", "Sign in with Phantom to get test SOL.");
  }

  const existing = await readGrant(destination);
  if (existing) {
    const reconciled = await reconcileGrant(existing);
    if (reconciled.status === "confirmed") {
      return {
        httpStatus: 200,
        body: {
          status: "confirmed",
          wallet: destination,
          amountLamports: FAUCET_GRANT_LAMPORTS,
          signature: reconciled.signature,
          message: "This wallet already received 0.1 test SOL.",
        },
      };
    }
    if (reconciled.status === "submitted") {
      return pendingResponse(destination, reconciled);
    }
    if (reconciled.status === "reserved") {
      const submitted = await signPersistAndBroadcast(destination);
      if (submitted.status === "confirmed") {
        return {
          httpStatus: 200,
          body: {
            status: "confirmed",
            wallet: destination,
            amountLamports: FAUCET_GRANT_LAMPORTS,
            signature: submitted.signature,
            message: "0.1 test SOL arrived. Balance updated from chain.",
          },
        };
      }
      return pendingResponse(destination, submitted);
    }
  }

  const availability = await getFaucetAvailability();
  if (!availability.available) {
    return {
      httpStatus: 503,
      body: {
        status: "unavailable",
        reason: availability.reason,
        message: availability.message,
        fallbackLinks: availability.fallbackLinks,
      },
    };
  }

  const ipHash = await hashIp(clientIp(request));
  const reserved = await reserveGrant(destination, ipHash, Boolean(existing));
  if (!reserved.ok) {
    if (reserved.existing) {
      const reconciled = await reconcileGrant(reserved.existing);
      if (reconciled.status === "confirmed") {
        return {
          httpStatus: 200,
          body: {
            status: "confirmed",
            wallet: destination,
            amountLamports: FAUCET_GRANT_LAMPORTS,
            signature: reconciled.signature,
            message: "This wallet already received 0.1 test SOL.",
          },
        };
      }
      return pendingResponse(destination, reconciled);
    }
    return {
      httpStatus: 503,
      body: {
        status: "unavailable",
        reason: reserved.reason,
        message: reserved.message,
        fallbackLinks: PUBLIC_FAUCET_LINKS,
      },
    };
  }

  const submitted = await signPersistAndBroadcast(destination);
  if (submitted.status === "confirmed") {
    return {
      httpStatus: 200,
      body: {
        status: "confirmed",
        wallet: destination,
        amountLamports: FAUCET_GRANT_LAMPORTS,
        signature: submitted.signature,
        message: "0.1 test SOL arrived. Balance updated from chain.",
      },
    };
  }
  return pendingResponse(destination, submitted);
}

export async function readFaucetBody(request: Request): Promise<void> {
  const length = Number.parseInt(request.headers.get("content-length") ?? "0", 10);
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    throw new FaucetError(413, "too-large", "Request is too large.");
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new FaucetError(413, "too-large", "Request is too large.");
  }
  if (looksLikeSecret(text)) {
    throw new FaucetError(400, "rejected", "That value was rejected.");
  }
}

export class FaucetError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function reserveGrant(
  wallet: string,
  ipHash: string,
  retryFailed: boolean,
): Promise<
  | { ok: true }
  | { ok: false; existing?: GrantRow; reason: FaucetAvailability["reason"]; message: string }
> {
  if (retryFailed) {
    const updated = await sql<GrantRow>(
      `update faucet_grants
       set status = 'reserved',
           signature = null,
           blockhash = null,
           last_valid_block_height = null,
           signed_tx = null,
           ip_hash = $2,
           updated_at = now()
       where wallet = $1 and status = 'failed'
       returning wallet, amount_lamports, status, signature, blockhash, last_valid_block_height, signed_tx`,
      [wallet, ipHash],
    );
    if (updated[0]) {
      return { ok: true };
    }
    const existing = await readGrant(wallet);
    return {
      ok: false,
      existing: existing ?? undefined,
      reason: "unavailable",
      message: "The test SOL faucet is unavailable.",
    };
  }

  const day = utcDay();
  await sql(
    `insert into faucet_daily_usage (day, granted) values ($1::date, 0)
     on conflict (day) do nothing`,
    [day],
  );
  const daily = await sql<{ granted: number }>(
    `update faucet_daily_usage
     set granted = granted + 1
     where day = $1::date and granted < $2
     returning granted`,
    [day, faucetDailyCap()],
  );
  if (daily.length === 0) {
    return {
      ok: false,
      reason: "daily-cap",
      message: "The test SOL faucet has reached today's grant limit.",
    };
  }

  const hour = utcHourStart();
  await sql(
    `insert into faucet_ip_usage (ip_hash, hour_start, granted) values ($1, $2::timestamptz, 0)
     on conflict (ip_hash, hour_start) do nothing`,
    [ipHash, hour],
  );
  const ip = await sql<{ granted: number }>(
    `update faucet_ip_usage
     set granted = granted + 1
     where ip_hash = $1 and hour_start = $2::timestamptz and granted < $3
     returning granted`,
    [ipHash, hour, faucetIpHourlyCap()],
  );
  if (ip.length === 0) {
    await decrementDaily(day);
    return {
      ok: false,
      reason: "unavailable",
      message: "Too many test SOL requests from this network. Try again later.",
    };
  }

  try {
    const inserted = await sql<GrantRow>(
      `insert into faucet_grants (wallet, amount_lamports, status, ip_hash)
       values ($1, $2, 'reserved', $3)
       on conflict (wallet) do nothing
       returning wallet, amount_lamports, status, signature, blockhash, last_valid_block_height, signed_tx`,
      [wallet, FAUCET_GRANT_LAMPORTS, ipHash],
    );
    if (inserted[0]) {
      return { ok: true };
    }
    await decrementDaily(day);
    await decrementIp(ipHash, hour);
    const existing = await readGrant(wallet);
    return {
      ok: false,
      existing: existing ?? undefined,
      reason: "unavailable",
      message: "The test SOL faucet is unavailable.",
    };
  } catch (error) {
    await decrementDaily(day);
    await decrementIp(ipHash, hour);
    throw error;
  }
}

async function signPersistAndBroadcast(wallet: string): Promise<GrantRow> {
  const connection = getConnection();
  await assertDevnet(connection);
  const treasury = await getTreasuryKeypair();
  const balance = await connection.getBalance(treasury.publicKey, "confirmed");
  if (balance < minTreasuryForGrant()) {
    await markGrantFailed(wallet);
    throw new FaucetError(
      503,
      "unavailable",
      balance <= 0
        ? "The test SOL treasury is empty. Drydock cannot send a grant right now."
        : "The test SOL treasury cannot send a grant right now.",
    );
  }

  const latest = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: treasury.publicKey,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
  }).add(
    SystemProgram.transfer({
      fromPubkey: treasury.publicKey,
      toPubkey: new PublicKey(wallet),
      lamports: Number(FAUCET_GRANT_LAMPORTS),
    }),
  );
  tx.sign(treasury);
  const signature = signatureOf(tx);
  const signedTx = Buffer.from(tx.serialize()).toString("base64");

  await sql(
    `update faucet_grants
     set status = 'submitted',
         signature = $2,
         blockhash = $3,
         last_valid_block_height = $4,
         signed_tx = $5,
         updated_at = now()
     where wallet = $1`,
    [wallet, signature, latest.blockhash, latest.lastValidBlockHeight, signedTx],
  );

  try {
    await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!/already been processed|already processed/i.test(message)) {
      // Keep the grant pending and reconcile the original signature.
    }
  }

  const row = await readGrant(wallet);
  if (!row) {
    throw new FaucetError(500, "unavailable", "The test SOL faucet is unavailable.");
  }
  return reconcileGrant(row);
}

async function reconcileGrant(row: GrantRow): Promise<GrantRow> {
  if (row.status === "confirmed") {
    return row;
  }
  if (!row.signature || row.last_valid_block_height == null) {
    return row;
  }

  const connection = getConnection();
  await assertDevnet(connection);
  const outcome = await signatureOutcome(row.signature, Number(row.last_valid_block_height));
  if (outcome === "confirmed") {
    await sql(
      `update faucet_grants
       set status = 'confirmed', confirmed_at = now(), updated_at = now(), signed_tx = null
       where wallet = $1`,
      [row.wallet],
    );
    return { ...row, status: "confirmed" };
  }
  if (outcome === "pending") {
    if (row.signed_tx) {
      try {
        await connection.sendRawTransaction(Buffer.from(row.signed_tx, "base64"), {
          skipPreflight: true,
          preflightCommitment: "confirmed",
        });
      } catch {
        // Keep pending and return the original signature.
      }
    }
    const again = await signatureOutcome(row.signature, Number(row.last_valid_block_height));
    if (again === "confirmed") {
      await sql(
        `update faucet_grants
         set status = 'confirmed', confirmed_at = now(), updated_at = now(), signed_tx = null
         where wallet = $1`,
        [row.wallet],
      );
      return { ...row, status: "confirmed" };
    }
    return { ...row, status: "submitted" };
  }

  await markGrantFailed(row.wallet);
  return { ...row, status: "failed", signed_tx: null };
}

async function signatureOutcome(
  signature: string,
  lastValidBlockHeight: number,
): Promise<"confirmed" | "failed" | "pending"> {
  const connection = getConnection();
  const statuses = await connection.getSignatureStatuses([signature], {
    searchTransactionHistory: true,
  });
  const status = statuses.value[0];
  if (status?.err) {
    return "failed";
  }
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
    return "confirmed";
  }
  const height = await connection.getBlockHeight("confirmed");
  if (height > lastValidBlockHeight && !status) {
    return "failed";
  }
  return "pending";
}

async function readGrant(wallet: string): Promise<GrantRow | null> {
  const rows = await sql<GrantRow>(
    `select wallet, amount_lamports, status, signature, blockhash, last_valid_block_height, signed_tx
     from faucet_grants where wallet = $1`,
    [wallet],
  );
  return rows[0] ?? null;
}

async function markGrantFailed(wallet: string): Promise<void> {
  await sql(
    `update faucet_grants
     set status = 'failed', signed_tx = null, updated_at = now()
     where wallet = $1 and status <> 'confirmed'`,
    [wallet],
  );
}

async function dailyGrantCount(): Promise<number> {
  const rows = await sql<{ granted: number }>(
    `select granted from faucet_daily_usage where day = $1::date`,
    [utcDay()],
  );
  return Number(rows[0]?.granted ?? 0);
}

async function decrementDaily(day: string): Promise<void> {
  await sql(
    `update faucet_daily_usage set granted = granted - 1 where day = $1::date and granted > 0`,
    [day],
  );
}

async function decrementIp(ipHash: string, hour: string): Promise<void> {
  await sql(
    `update faucet_ip_usage
     set granted = granted - 1
     where ip_hash = $1 and hour_start = $2::timestamptz and granted > 0`,
    [ipHash, hour],
  );
}

function pendingResponse(wallet: string, row: GrantRow): {
  httpStatus: number;
  body: Record<string, unknown>;
} {
  return {
    httpStatus: 202,
    body: {
      status: "pending",
      wallet,
      amountLamports: FAUCET_GRANT_LAMPORTS,
      signature: row.signature,
      message: "Sending 0.1 test SOL.",
    },
  };
}

function toGrant(row: GrantRow): FaucetGrant {
  return {
    wallet: row.wallet,
    amountLamports: String(row.amount_lamports),
    status: row.status,
    signature: row.signature,
  };
}

function unavailable(
  reason: FaucetAvailability["reason"],
  message: string,
): FaucetAvailability {
  return {
    enabled: faucetEnabled(),
    available: false,
    reason,
    message,
    grantLamports: FAUCET_GRANT_LAMPORTS,
    fallbackLinks: PUBLIC_FAUCET_LINKS,
  };
}

function minTreasuryForGrant(): number {
  return Number(FAUCET_GRANT_LAMPORTS) + FAUCET_RESERVE_LAMPORTS + FAUCET_FEE_BUFFER_LAMPORTS;
}

function normalizeWallet(value: string): string | null {
  try {
    return new PublicKey(value).toBase58();
  } catch {
    return null;
  }
}

async function hashIp(ip: string): Promise<string> {
  const secret = await getSessionSecret();
  return createHmac("sha256", secret).update(ip).digest("hex");
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function utcHourStart(): string {
  const now = new Date();
  now.setUTCMinutes(0, 0, 0);
  return now.toISOString();
}

function looksLikeSecret(text: string): boolean {
  const words = text.trim().split(/\s+/);
  if (words.length >= 12 && words.length <= 24 && words.every((word) => /^[a-z]+$/i.test(word))) {
    return true;
  }
  return /\b([1-9A-HJ-NP-Za-km-z]{64,88})\b/.test(text);
}

function signatureOf(tx: Transaction): string {
  const signature = tx.signature;
  if (!signature) {
    throw new Error("grant transaction is unsigned");
  }
  return encodeSignature(signature);
}

function encodeSignature(signature: Buffer): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let zeros = 0;
  while (zeros < signature.length && signature[zeros] === 0) {
    zeros += 1;
  }
  const digits = [0];
  for (let i = zeros; i < signature.length; i += 1) {
    let carry = signature[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  return "1".repeat(zeros) + digits.reverse().map((digit) => alphabet[digit]).join("");
}
