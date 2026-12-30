import { createHash } from "node:crypto";
import { BN } from "@coral-xyz/anchor";

export function bnFromBigInt(value: bigint): BN {
  return new BN(value.toString(10), 10);
}

export function bnToString(value: BN | { toString(base?: number): string }): string {
  return value.toString(10);
}

export function hashMessage(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
