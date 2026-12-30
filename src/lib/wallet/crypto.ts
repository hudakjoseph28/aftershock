import "server-only";

import { createHash, createHmac, createPublicKey, randomBytes, verify } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { AuthRequestError } from "@/lib/wallet/origin";
import { looksLikeSecretPaste } from "@/lib/wallet/phrase";

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function randomNonce(): string {
  return randomBytes(16).toString("hex");
}

export function randomSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashSessionToken(secret: string, token: string): string {
  return createHmac("sha256", secret).update(token).digest("hex");
}

export function hashRateLimitId(secret: string, value: string): string {
  return createHash("sha256").update(`${secret}:${value}`).digest("hex");
}

export function parseWalletAddress(value: unknown): string {
  if (typeof value !== "string") {
    throw new AuthRequestError(400, "invalid wallet");
  }
  const wallet = value.trim();
  if (wallet === "" || looksLikeSecretPaste(wallet) || looksLikeSecretPaste(value)) {
    throw new AuthRequestError(400, "invalid wallet");
  }
  try {
    return new PublicKey(wallet).toBase58();
  } catch {
    throw new AuthRequestError(400, "invalid wallet");
  }
}

export function decodeSignature(value: unknown): Uint8Array {
  if (typeof value !== "string" || value.trim() === "") {
    throw new AuthRequestError(400, "invalid signature");
  }
  if (looksLikeSecretPaste(value)) {
    throw new AuthRequestError(400, "invalid signature");
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(value, "base64");
  } catch {
    throw new AuthRequestError(400, "invalid signature");
  }
  if (bytes.length !== 64) {
    throw new AuthRequestError(400, "invalid signature");
  }
  return bytes;
}

export function verifyWalletSignature(
  wallet: string,
  message: string,
  signature: Uint8Array,
): boolean {
  try {
    const raw = new PublicKey(wallet).toBytes();
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(raw)]),
      format: "der",
      type: "spki",
    });
    return verify(null, Buffer.from(message, "utf8"), key, Buffer.from(signature));
  } catch {
    return false;
  }
}
