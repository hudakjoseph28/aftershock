const PHRASE_WORD_COUNTS = new Set([12, 15, 18, 21, 24]);

export const PHRASE_PASTE_WARNING =
  "That looks like a recovery phrase. It was cleared. Never paste a recovery phrase here.";
export const PHRASE_PASTE_HELPER = "Use a public address only.";
export const SECRET_PASTE_WARNING =
  "Never enter a recovery phrase or private key here.";

export function looksLikeRecoveryPhrase(value: string): boolean {
  const words = value
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!PHRASE_WORD_COUNTS.has(words.length)) {
    return false;
  }
  return words.every((word) => word.length >= 3 && word.length <= 8);
}

export function looksLikePrivateKey(value: string): boolean {
  const compact = value.trim();
  if (compact === "") {
    return false;
  }
  const noSpace = compact.replace(/\s+/g, "");
  if (/^\d+(,\d+){63}$/.test(noSpace)) {
    return true;
  }
  if (compact.startsWith("[") && compact.endsWith("]")) {
    try {
      const parsed: unknown = JSON.parse(compact);
      if (
        Array.isArray(parsed) &&
        parsed.length === 64 &&
        parsed.every(
          (item) =>
            typeof item === "number" &&
            Number.isInteger(item) &&
            item >= 0 &&
            item <= 255,
        )
      ) {
        return true;
      }
    } catch {
      // Not a key array.
    }
  }
  if (/^[0-9a-fA-F]{64}$/.test(compact) || /^[0-9a-fA-F]{128}$/.test(compact)) {
    return true;
  }
  if (/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(compact)) {
    return true;
  }
  return false;
}

export function looksLikeSecretPaste(value: string): boolean {
  return looksLikeRecoveryPhrase(value) || looksLikePrivateKey(value);
}

export function secretPasteWarning(value: string): string {
  if (looksLikeRecoveryPhrase(value)) {
    return PHRASE_PASTE_WARNING;
  }
  return SECRET_PASTE_WARNING;
}
