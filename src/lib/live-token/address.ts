const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_SET = new Set(BASE58_ALPHABET.split(""));

export function isContractAddress(value: string): boolean {
  if (value.length < 32 || value.length > 44) {
    return false;
  }
  for (const char of value) {
    if (!BASE58_SET.has(char)) {
      return false;
    }
  }
  return true;
}

export function normalizeAddress(value: string): string {
  return value.trim();
}
