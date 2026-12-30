import { SAMPLE_LIVE_MINTS } from "./constants";

const SAMPLE_SET = new Set<string>(SAMPLE_LIVE_MINTS);

export function isSampleMint(address: string): boolean {
  return SAMPLE_SET.has(address.trim());
}
