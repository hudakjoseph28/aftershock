import { PublicKey } from "@solana/web3.js";
import { ChainError } from "@/lib/chain/errors";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const INTEGER = /^[0-9]+$/;
const TICKER = /^[A-Z0-9]{2,8}$/;
const ARTWORK = /^(0[1-8])$/;
const PRESETS = new Set(["simple", "anti-sniper", "steep", "layered"]);

export const ARTWORK_PRESETS = ["01", "02", "03", "04", "05", "06", "07", "08"] as const;
export const PRESET_IDS = ["simple", "anti-sniper", "steep", "layered"] as const;
export type ChainPresetId = (typeof PRESET_IDS)[number];

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ChainError(400, "Request body must be a JSON object.", "invalid_body");
  }
  return value as Record<string, unknown>;
}

export function rejectSecretMaterial(value: unknown): void {
  if (typeof value === "string") {
    if (looksLikeSecret(value)) {
      throw new ChainError(
        400,
        "That value looks like a recovery phrase or private key. It was rejected and was not stored.",
        "secret_rejected",
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 64 && value.every((item) => typeof item === "number")) {
      throw new ChainError(
        400,
        "That value looks like a recovery phrase or private key. It was rejected and was not stored.",
        "secret_rejected",
      );
    }
    for (const item of value) {
      rejectSecretMaterial(item);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      const lowered = key.toLowerCase();
      if (
        lowered.includes("secret") ||
        lowered.includes("private") ||
        lowered.includes("mnemonic") ||
        lowered.includes("seed") ||
        lowered.includes("keypair")
      ) {
        throw new ChainError(
          400,
          "Mint secrets and private keys stay in the browser. Send only public keys.",
          "secret_rejected",
        );
      }
      rejectSecretMaterial(nested);
    }
  }
}

export function looksLikeSecret(value: string): boolean {
  const trimmed = value.trim();
  const words = trimmed.split(/\s+/);
  if (
    words.length >= 12 &&
    words.length <= 24 &&
    words.every((word) => /^[a-z]+$/.test(word))
  ) {
    return true;
  }
  if (BASE58.test(trimmed) && trimmed.length >= 80) {
    return true;
  }
  return false;
}

export function requireString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new ChainError(400, `${key} is required.`, "invalid_input");
  }
  return value.trim();
}

export function optionalString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (value == null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new ChainError(400, `${key} must be text.`, "invalid_input");
  }
  return value.trim();
}

export function parsePublicKey(value: string, label: string): PublicKey {
  if (!BASE58.test(value) || value.length < 32 || value.length > 44) {
    throw new ChainError(400, `${label} is not a valid public address.`, "invalid_address");
  }
  try {
    return new PublicKey(value);
  } catch {
    throw new ChainError(400, `${label} is not a valid public address.`, "invalid_address");
  }
}

export function parseSignature(value: string): string {
  if (!BASE58.test(value) || value.length < 64 || value.length > 90) {
    throw new ChainError(400, "Transaction signature is invalid.", "invalid_signature");
  }
  return value;
}

export function parseBaseUnits(value: unknown, label: string): bigint {
  if (typeof value !== "string" || !INTEGER.test(value)) {
    throw new ChainError(
      400,
      `${label} must be an integer string in base units.`,
      "invalid_amount",
    );
  }
  const amount = BigInt(value);
  if (amount <= BigInt(0)) {
    throw new ChainError(400, `${label} must be greater than zero.`, "invalid_amount");
  }
  return amount;
}

export function parseSlippageBps(value: unknown): number {
  if (value == null) {
    return 100;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new ChainError(400, "slippageBps must be an integer from 0 to 10000.", "invalid_input");
  }
  return value;
}

export function parseName(value: string): string {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length < 1 || bytes.length > 24) {
    throw new ChainError(400, "Name must be 1 to 24 UTF-8 bytes.", "invalid_input");
  }
  return value;
}

export function parseSymbol(value: string): string {
  if (!TICKER.test(value)) {
    throw new ChainError(400, "Ticker must be 2 to 8 uppercase letters or numbers.", "invalid_input");
  }
  return value;
}

export function parseDescription(value: string): string {
  if (value.length > 140) {
    throw new ChainError(400, "Description must be 140 characters or fewer.", "invalid_input");
  }
  return value;
}

export function parseArtwork(value: string): string {
  const normalized = value.replace(/\.png$/i, "");
  if (!ARTWORK.test(normalized)) {
    throw new ChainError(400, "Artwork must be one of the preset designs.", "invalid_input");
  }
  return normalized;
}

export function parsePresetId(value: string): ChainPresetId {
  if (!PRESETS.has(value)) {
    throw new ChainError(400, "Unknown launch preset.", "invalid_input");
  }
  return value as ChainPresetId;
}

export function parseKind(value: string): "launch" | "buy" | "sell" | "transfer" {
  if (value === "launch" || value === "buy" || value === "sell" || value === "transfer") {
    return value;
  }
  throw new ChainError(400, "Unsupported transaction kind.", "invalid_kind");
}

export function parseSide(value: string): "buy" | "sell" {
  if (value === "buy" || value === "sell") {
    return value;
  }
  throw new ChainError(400, "Quote side must be buy or sell.", "invalid_input");
}
