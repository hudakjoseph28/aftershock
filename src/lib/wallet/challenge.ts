import "server-only";

import type { WalletSession } from "@/lib/contract";
import { getSessionSecret } from "@/lib/secrets";
import { CHALLENGE_TTL_MS, SOLANA_DEVNET_CHAIN } from "@/lib/wallet/constants";
import {
  decodeSignature,
  hashRateLimitId,
  parseWalletAddress,
  randomNonce,
  verifyWalletSignature,
} from "@/lib/wallet/crypto";
import { AuthRequestError, originHost, resolveChallengeOrigin } from "@/lib/wallet/origin";
import { looksLikeSecretPaste } from "@/lib/wallet/phrase";
import { createWalletSession } from "@/lib/wallet/session";
import {
  consumeChallenge,
  hitRateLimit,
  insertChallenge,
  readChallenge,
  sweepExpiredAuthRows,
} from "@/lib/wallet/store";

const CHALLENGE_WINDOW_MS = 10 * 60 * 1000;
const CHALLENGE_WALLET_LIMIT = 8;
const CHALLENGE_IP_LIMIT = 30;

export type IssuedChallenge = {
  nonce: string;
  wallet: string;
  message: string;
  expiresAt: string;
};

export async function issueChallenge(
  request: Request,
  body: unknown,
  ip: string,
): Promise<IssuedChallenge> {
  await sweepExpiredAuthRows();
  const wallet = parseWalletAddress(readField(body, "wallet"));
  const origin = resolveChallengeOrigin(request);
  const secret = await getSessionSecret();
  await hitRateLimit(
    `challenge:wallet:${hashRateLimitId(secret, wallet)}`,
    CHALLENGE_WALLET_LIMIT,
    CHALLENGE_WINDOW_MS,
  );
  await hitRateLimit(
    `challenge:ip:${hashRateLimitId(secret, ip)}`,
    CHALLENGE_IP_LIMIT,
    CHALLENGE_WINDOW_MS,
  );

  const nonce = randomNonce();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + CHALLENGE_TTL_MS);
  const message = buildChallengeMessage({
    domain: originHost(origin),
    wallet,
    origin,
    nonce,
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });
  await insertChallenge({ nonce, wallet, origin, message, expiresAt });
  return {
    nonce,
    wallet,
    message,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function verifyChallenge(
  request: Request,
  body: unknown,
): Promise<{ session: WalletSession; token: string }> {
  const wallet = parseWalletAddress(readField(body, "wallet"));
  const nonce = readNonce(readField(body, "nonce"));
  const signature = decodeSignature(readField(body, "signature"));
  const origin = resolveChallengeOrigin(request);
  const stored = await readChallenge(nonce);
  if (!stored) {
    throw new AuthRequestError(400, "challenge not found");
  }
  if (stored.consumed_at) {
    throw new AuthRequestError(400, "challenge already used");
  }
  if (new Date(stored.expires_at).getTime() <= Date.now()) {
    throw new AuthRequestError(400, "challenge expired");
  }
  if (stored.wallet !== wallet) {
    throw new AuthRequestError(400, "wallet mismatch");
  }
  if (stored.origin !== origin) {
    throw new AuthRequestError(400, "origin mismatch");
  }
  if (!verifyWalletSignature(wallet, stored.message, signature)) {
    throw new AuthRequestError(401, "invalid signature");
  }
  const consumed = await consumeChallenge(nonce);
  if (!consumed) {
    throw new AuthRequestError(400, "challenge already used");
  }
  return createWalletSession({
    wallet,
    nonce,
    origin,
  });
}

export function buildChallengeMessage(input: {
  domain: string;
  wallet: string;
  origin: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
}): string {
  return [
    `${input.domain} wants you to sign in with your Solana account:`,
    input.wallet,
    "",
    "This signature does not transfer funds. It proves you control this address.",
    "",
    `URI: ${input.origin}`,
    "Version: 1",
    `Chain ID: ${SOLANA_DEVNET_CHAIN}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expiration Time: ${input.expiresAt}`,
  ].join("\n");
}

function readField(body: unknown, key: string): unknown {
  if (!body || typeof body !== "object") {
    throw new AuthRequestError(400, "invalid request");
  }
  const value = (body as Record<string, unknown>)[key];
  if (typeof value === "string" && looksLikeSecretPaste(value)) {
    throw new AuthRequestError(400, "invalid request");
  }
  return value;
}

function readNonce(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{32}$/.test(value)) {
    throw new AuthRequestError(400, "invalid nonce");
  }
  return value;
}
