const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_SET = new Set(BASE58_ALPHABET.split(""));

export function isBase58(value: string, min: number, max: number): boolean {
  if (value.length < min || value.length > max) {
    return false;
  }
  for (const char of value) {
    if (!BASE58_SET.has(char)) {
      return false;
    }
  }
  return true;
}

export function isAddress(value: string): boolean {
  return isBase58(value, 32, 44);
}

export function isSignature(value: string): boolean {
  return isBase58(value, 64, 88);
}

export function shorten(value: string, left = 4, right = 4): string {
  if (value.length <= left + right + 1) {
    return value;
  }
  return `${value.slice(0, left)}…${value.slice(-right)}`;
}
