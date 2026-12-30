import type { TapeTrade } from "./types";
import { asDecimal, asNumber, unixFromIso } from "./numbers";

interface GeckoTradeAttributes {
  block_number?: number;
  block_timestamp?: string;
  tx_hash?: string;
  tx_from_address?: string;
  kind?: string;
  from_token_address?: string;
  to_token_address?: string;
  from_token_amount?: string;
  to_token_amount?: string;
  price_from_in_currency_token?: string;
  price_to_in_currency_token?: string;
  volume_in_usd?: string;
  tx_index?: number;
}

interface GeckoTradeRow {
  id?: string;
  attributes?: GeckoTradeAttributes;
}

export function parseGeckoTrades(
  body: unknown,
  mint: string,
  poolAddress: string,
): TapeTrade[] {
  const rows = (body as { data?: GeckoTradeRow[] } | null)?.data;
  if (!Array.isArray(rows)) {
    return [];
  }
  const trades: TapeTrade[] = [];
  for (const row of rows) {
    const parsed = parseGeckoTrade(row, mint, poolAddress);
    if (parsed) {
      trades.push(parsed);
    }
  }
  return trades;
}

export function parseGeckoTrade(
  row: GeckoTradeRow,
  mint: string,
  poolAddress: string,
): TapeTrade | null {
  const attr = row.attributes;
  if (!attr) {
    return null;
  }
  const kind = (attr.kind ?? "").toLowerCase();
  if (kind !== "buy" && kind !== "sell") {
    return null;
  }
  const wallet = attr.tx_from_address?.trim();
  const txHash = attr.tx_hash?.trim();
  const timestampUnix = unixFromIso(attr.block_timestamp ?? "");
  if (!wallet || !txHash || timestampUnix <= 0) {
    return null;
  }

  const fromMint = attr.from_token_address ?? "";
  const toMint = attr.to_token_address ?? "";
  const fromAmount = asNumber(attr.from_token_amount);
  const toAmount = asNumber(attr.to_token_amount);
  const tokenAmount = kind === "buy" ? toAmount : fromAmount;
  const quoteAmount = kind === "buy" ? fromAmount : toAmount;
  const tokenAmountText =
    (kind === "buy" ? attr.to_token_amount : attr.from_token_amount) ??
    asDecimal(tokenAmount);
  const quoteAmountText =
    (kind === "buy" ? attr.from_token_amount : attr.to_token_amount) ??
    asDecimal(quoteAmount);
  if (tokenAmount <= 0 || quoteAmount <= 0) {
    return null;
  }
  if (kind === "buy" && toMint !== mint) {
    return null;
  }
  if (kind === "sell" && fromMint !== mint) {
    return null;
  }

  const priceQuote =
    kind === "buy"
      ? asNumber(attr.price_to_in_currency_token) || quoteAmount / tokenAmount
      : asNumber(attr.price_from_in_currency_token) || quoteAmount / tokenAmount;

  return {
    id: row.id?.trim() || `${txHash}:${poolAddress}:${timestampUnix}`,
    txHash,
    wallet,
    side: kind,
    timestampUnix,
    blockNumber: typeof attr.block_number === "number" ? attr.block_number : 0,
    txIndex: parseTxIndex(row.id, attr.tx_index),
    poolAddress,
    tokenAmount: tokenAmountText,
    quoteAmount: quoteAmountText,
    priceQuote:
      (kind === "buy"
        ? attr.price_to_in_currency_token
        : attr.price_from_in_currency_token) ?? asDecimal(priceQuote),
    volumeUsd: attr.volume_in_usd ? asDecimal(asNumber(attr.volume_in_usd)) : undefined,
  };
}

export function parseTxIndex(
  id: string | undefined,
  explicit?: number,
): number | null {
  if (typeof explicit === "number" && Number.isFinite(explicit)) {
    return explicit;
  }
  if (!id) {
    return null;
  }
  const match = id.match(/_(\d+)_(\d+)$/);
  if (!match) {
    return null;
  }
  const index = Number(match[1]);
  return Number.isFinite(index) ? index : null;
}

export function compareTapeOrder(a: TapeTrade, b: TapeTrade): number {
  if (a.blockNumber > 0 && b.blockNumber > 0 && a.blockNumber !== b.blockNumber) {
    return a.blockNumber - b.blockNumber;
  }
  if (
    a.txIndex !== null &&
    b.txIndex !== null &&
    a.blockNumber === b.blockNumber &&
    a.txIndex !== b.txIndex
  ) {
    return a.txIndex - b.txIndex;
  }
  if (a.timestampUnix !== b.timestampUnix) {
    return a.timestampUnix - b.timestampUnix;
  }
  return a.txHash.localeCompare(b.txHash);
}

export function sortTape(trades: TapeTrade[]): TapeTrade[] {
  return [...trades].sort(compareTapeOrder);
}

export function orderKnown(a: TapeTrade, b: TapeTrade): boolean {
  if (a.blockNumber > 0 && b.blockNumber > 0 && a.blockNumber !== b.blockNumber) {
    return true;
  }
  if (
    a.txIndex !== null &&
    b.txIndex !== null &&
    a.txIndex !== b.txIndex &&
    a.blockNumber === b.blockNumber
  ) {
    return true;
  }
  return a.timestampUnix !== b.timestampUnix;
}

export function dedupeTape(trades: TapeTrade[]): TapeTrade[] {
  const seen = new Set<string>();
  const out: TapeTrade[] = [];
  for (const trade of sortTape(trades)) {
    const key = `${trade.txHash}:${trade.wallet}:${trade.side}:${trade.tokenAmount}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(trade);
  }
  return out;
}
