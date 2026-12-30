export interface TapeCursor {
  timestampUnix: number;
  txHash: string;
  id: string;
}

export function encodeCursor(cursor: TapeCursor): string {
  return `v1:${cursor.timestampUnix}:${cursor.txHash}:${cursor.id}`;
}

export function decodeCursor(raw: string | undefined): TapeCursor | null {
  if (!raw) {
    return null;
  }
  const parts = raw.split(":");
  if (parts[0] !== "v1" || parts.length < 4) {
    return null;
  }
  const timestampUnix = Number(parts[1]);
  const txHash = parts[2] ?? "";
  const id = parts.slice(3).join(":");
  if (!Number.isFinite(timestampUnix) || timestampUnix <= 0 || !txHash || !id) {
    return null;
  }
  return { timestampUnix, txHash, id };
}

export function isAfterCursor(
  trade: { timestampUnix: number; txHash: string; id: string },
  cursor: TapeCursor,
): boolean {
  if (trade.timestampUnix !== cursor.timestampUnix) {
    return trade.timestampUnix > cursor.timestampUnix;
  }
  if (trade.txHash !== cursor.txHash) {
    return trade.txHash > cursor.txHash;
  }
  return trade.id > cursor.id;
}
