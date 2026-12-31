export type SellCursorKind = "ready" | "heartbeat" | "sell";

export interface SellAlertCursor {
  kind: SellCursorKind;
  timestampUnix: number;
  txHash: string;
  id: string;
  raw: string;
}

export function encodeReadyCursor(timestampUnix: number): string {
  return `v1:${timestampUnix}:ready`;
}

export function encodeHeartbeatCursor(timestampUnix: number): string {
  return `v1:${timestampUnix}:heartbeat`;
}

export function encodeSellCursor(
  timestampUnix: number,
  txHash: string,
  tradeId: string,
): string {
  return `v1:${timestampUnix}:${txHash}:${tradeId}`;
}

export function decodeSellCursor(raw: string | undefined | null): SellAlertCursor | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  const parts = trimmed.split(":");
  if (parts[0] !== "v1" || parts.length < 3) {
    return null;
  }
  const timestampUnix = Number(parts[1]);
  if (!Number.isFinite(timestampUnix) || timestampUnix <= 0) {
    return null;
  }
  if (parts.length === 3 && (parts[2] === "ready" || parts[2] === "heartbeat")) {
    return {
      kind: parts[2],
      timestampUnix,
      txHash: parts[2],
      id: parts[2],
      raw: trimmed,
    };
  }
  if (parts.length < 4) {
    return null;
  }
  const txHash = parts[2] ?? "";
  const id = parts.slice(3).join(":");
  if (!txHash || !id) {
    return null;
  }
  return {
    kind: "sell",
    timestampUnix,
    txHash,
    id,
    raw: trimmed,
  };
}

export function sellIsAfterCursor(
  sell: { timestampUnix: number; txHash: string; tradeId: string },
  cursor: SellAlertCursor,
): boolean {
  if (cursor.kind === "ready" || cursor.kind === "heartbeat") {
    return sell.timestampUnix > cursor.timestampUnix;
  }
  if (sell.timestampUnix !== cursor.timestampUnix) {
    return sell.timestampUnix > cursor.timestampUnix;
  }
  if (sell.txHash !== cursor.txHash) {
    return sell.txHash > cursor.txHash;
  }
  return sell.tradeId > cursor.id;
}

export function resumeCursorFromHeaders(
  lastEventId: string | null,
  queryCursor: string | null,
): string | undefined {
  const header = lastEventId?.trim();
  if (header) {
    return header;
  }
  const query = queryCursor?.trim();
  return query || undefined;
}
