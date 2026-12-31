import { Connection, PublicKey } from "@solana/web3.js";
import { isContractAddress } from "@/lib/live-token/address";
import type { DrydockResult } from "@/lib/live-token/contract";
import { fail, ok } from "@/lib/live-token/errors";
import { loadTokenMetadata } from "@/lib/live-token/metadata";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import {
  ensureMainnet,
  getSignaturesForAddress,
  withRpcRetry,
} from "@/lib/live-token/rpc";
import { startDeadline, withDeadline } from "@/lib/engine/deadline";
import { mintInfo } from "@/lib/live-token/pool";
import { MAX_WATCH_WALLETS } from "@/lib/market-tape/constants";
import { heliusRpcUrl, redactSecrets } from "@/lib/wallet-analytics/helius";
import {
  decodeSellCursor,
  encodeReadyCursor,
  encodeSellCursor,
  sellIsAfterCursor,
  type SellAlertCursor,
} from "./sell-cursor";
import {
  SELL_ALERT_DISCLAIMER,
  sellAlertText,
  sellFromParsedTx,
  type DetectedSell,
  type ParsedSellTx,
} from "./sell-parse";

export const SELL_ALERT_TARGET_LATENCY_MS = 5000;
export const SELL_ALERT_HEARTBEAT_MS = 15000;
export const SELL_ALERT_POLL_INTERVAL_MS = 2000;
export const SELL_ALERT_SCAN_INTERVAL_MS = 1000;
export const SELL_ALERT_BUFFER_MS = 10 * 60 * 1000;
export const SELL_ALERT_BUFFER_LIMIT = 200;
const SIGNATURE_LIMIT = 25;
const MAX_TX_VERSION = 1;
const PARSE_CONCURRENCY = 3;
const WATCH_IDLE_MS = 30_000;

export interface SellAlertRequest {
  address?: string;
  mint?: string;
  wallets: string[] | string;
  cursor?: string;
}

export interface SellAlertEvent {
  type: "wallet-sell";
  mint: string;
  wallet: string;
  txHash: string;
  tradeId: string;
  side: "sell";
  timestampUnix: number;
  tokenAmount: string;
  quoteAmount: string;
  quoteAsset: string;
  supplyShareBps: number;
  priceQuote: string;
  poolAddress: string;
  label: null;
  alert: string;
  disclaimer: string;
  cursor: string;
}

export interface SellAlertReady {
  mint: string;
  inputKind: string;
  poolAddress: string;
  wallets: string[];
  cursor: string;
  targetLatencyMs: number;
  heartbeatMs: number;
}

export interface SellAlertPollValue {
  mint: string;
  inputKind: string;
  poolAddress: string;
  cursor: string;
  changed: boolean;
  targetLatencyMs: number;
  pollIntervalMs: number;
  sells: SellAlertEvent[];
}

interface WatchIdentity {
  address: string;
  mint: string;
  inputKind: string;
  poolAddress: string;
  wallets: string[];
  symbol: string;
  decimals: number;
  supplyAtoms: bigint;
}

interface WatchState {
  key: string;
  identity: WatchIdentity;
  seenSignatures: Set<string>;
  sells: SellAlertEvent[];
  primed: boolean;
  scanning: Promise<void> | null;
  rescan: boolean;
  timer: ReturnType<typeof setInterval> | null;
  logSubs: Array<{ connection: Connection; id: number }>;
  inFlight: Set<string>;
  listeners: Set<(sell: SellAlertEvent) => void>;
  lastUsedMs: number;
}

const watches = new Map<string, WatchState>();

function watchKey(mint: string, wallets: string[]): string {
  return `${mint}:${[...wallets].sort().join(",")}`;
}

export function walletsFromUnknown(wallets: unknown): DrydockResult<string[]> {
  const list = Array.isArray(wallets)
    ? wallets
    : typeof wallets === "string"
      ? wallets.split(",")
      : [];
  const trimmed = list.map((value) => String(value).trim()).filter(Boolean);
  if (trimmed.length === 0) {
    return fail("invalid-request", "wallets must be a non-empty list", "wallets");
  }
  if (trimmed.length > MAX_WATCH_WALLETS) {
    return fail(
      "invalid-request",
      `At most ${MAX_WATCH_WALLETS} wallets can be watched in one request.`,
      "wallets",
    );
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const wallet of trimmed) {
    if (!isContractAddress(wallet)) {
      return fail("invalid-request", "Each wallet must be a Solana address.", "wallets");
    }
    if (!seen.has(wallet)) {
      seen.add(wallet);
      out.push(wallet);
    }
  }
  return ok(out);
}

export function addressFromRequest(req: {
  address?: string | null;
  mint?: string | null;
}): DrydockResult<string> {
  const address = (req.address ?? req.mint ?? "").trim();
  if (!address) {
    return fail("invalid-request", "address is required", "address");
  }
  return ok(address);
}

async function mintSupply(mint: string): Promise<{ decimals: number; supplyAtoms: bigint }> {
  const info = await mintInfo(mint);
  return {
    decimals: info.decimals,
    supplyAtoms: info.supply,
  };
}

export async function resolveSellAlertIdentity(
  req: SellAlertRequest,
): Promise<DrydockResult<WatchIdentity>> {
  const address = addressFromRequest(req);
  if (!address.ok) {
    return address;
  }
  const wallets = walletsFromUnknown(req.wallets);
  if (!wallets.ok) {
    return wallets;
  }
  const resolved = await resolveLiveAddress(address.value);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const supply = await mintSupply(resolved.value.mint);
    let symbol = resolved.value.symbol?.trim() || "";
    if (!symbol) {
      const metadata = await loadTokenMetadata(
        null,
        resolved.value.mint,
        resolved.value.dbcPoolAddress,
      );
      symbol = metadata.metadata.symbol?.trim() || metadata.metadata.name?.trim() || "";
    }
    if (!symbol) {
      symbol = resolved.value.mint.slice(0, 4);
    }
    return ok({
      address: address.value,
      mint: resolved.value.mint,
      inputKind: resolved.value.inputKind,
      poolAddress: resolved.value.activePoolAddress,
      wallets: wallets.value,
      symbol,
      decimals: resolved.value.decimals ?? supply.decimals,
      supplyAtoms: supply.supplyAtoms,
    });
  } catch (error) {
    return fail(
      "unknown-address",
      error instanceof Error ? error.message : "Mint state could not be read.",
      "address",
    );
  }
}

async function sellAlertConnection(): Promise<Connection> {
  const helius = heliusRpcUrl();
  if (helius) {
    return new Connection(helius, {
      commitment: "confirmed",
      disableRetryOnRateLimit: true,
    });
  }
  return ensureMainnet();
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const current = index;
      index += 1;
      out[current] = await work(items[current]!);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return out;
}

function pruneWatch(state: WatchState): void {
  const cutoff = Math.floor((Date.now() - SELL_ALERT_BUFFER_MS) / 1000);
  state.sells = state.sells
    .filter((sell) => sell.timestampUnix >= cutoff)
    .slice(-SELL_ALERT_BUFFER_LIMIT);
}

function rememberSell(state: WatchState, sell: SellAlertEvent): boolean {
  if (state.sells.some((row) => row.cursor === sell.cursor)) {
    return false;
  }
  state.sells.push(sell);
  state.sells.sort((a, b) => {
    if (a.timestampUnix !== b.timestampUnix) {
      return a.timestampUnix - b.timestampUnix;
    }
    if (a.txHash !== b.txHash) {
      return a.txHash.localeCompare(b.txHash);
    }
    return a.tradeId.localeCompare(b.tradeId);
  });
  pruneWatch(state);
  for (const listener of state.listeners) {
    listener(sell);
  }
  return true;
}

function toEvent(identity: WatchIdentity, detected: DetectedSell): SellAlertEvent {
  const cursor = encodeSellCursor(detected.timestampUnix, detected.txHash, detected.tradeId);
  return {
    type: "wallet-sell",
    mint: identity.mint,
    wallet: detected.wallet,
    txHash: detected.txHash,
    tradeId: detected.tradeId,
    side: "sell",
    timestampUnix: detected.timestampUnix,
    tokenAmount: detected.tokenAmount,
    quoteAmount: detected.quoteAmount,
    quoteAsset: detected.quoteAsset,
    supplyShareBps: detected.supplyShareBps,
    priceQuote: detected.priceQuote,
    poolAddress: identity.poolAddress,
    label: null,
    alert: sellAlertText(
      detected.tokenAmount,
      identity.symbol,
      detected.quoteAmount,
      detected.quoteAsset,
    ),
    disclaimer: SELL_ALERT_DISCLAIMER,
    cursor,
  };
}

async function parseSignature(
  connection: Connection,
  signature: string,
): Promise<ParsedSellTx | null> {
  try {
    const tx = await withRpcRetry(() =>
      connection.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: MAX_TX_VERSION,
        commitment: "confirmed",
      }),
    );
    return (tx as ParsedSellTx | null) ?? null;
  } catch (error) {
    void redactSecrets(error instanceof Error ? error.message : "");
    return null;
  }
}

async function ingestSignature(
  state: WatchState,
  wallet: string,
  signature: string,
  blockTime: number | null,
): Promise<void> {
  if (state.seenSignatures.has(signature) || state.inFlight.has(signature)) {
    return;
  }
  state.inFlight.add(signature);
  try {
    const connection = await sellAlertConnection();
    const tx = await parseSignature(connection, signature);
    if (!tx) {
      return;
    }
    state.seenSignatures.add(signature);
    const detected = sellFromParsedTx(tx, {
      wallet,
      mint: state.identity.mint,
      txHash: signature,
      supplyAtoms: state.identity.supplyAtoms,
      fallbackTime: blockTime ?? undefined,
    });
    if (detected) {
      rememberSell(state, toEvent(state.identity, detected));
    }
  } finally {
    state.inFlight.delete(signature);
  }
}

async function scanWatch(state: WatchState, emitLive: boolean): Promise<void> {
  if (state.scanning) {
    state.rescan = true;
    await state.scanning;
    if (state.rescan) {
      return scanWatch(state, emitLive);
    }
    return;
  }
  state.scanning = (async () => {
    do {
      state.rescan = false;
      await scanWatchOnce(state, emitLive);
    } while (state.rescan);
  })();

  try {
    await state.scanning;
  } finally {
    state.scanning = null;
  }
}

async function scanWatchOnce(state: WatchState, emitLive: boolean): Promise<void> {
  state.lastUsedMs = Date.now();
  const connection = await sellAlertConnection();
  const pending: Array<{ wallet: string; signature: string; blockTime: number | null }> = [];

  for (const wallet of state.identity.wallets) {
    try {
      let before: string | undefined;
      for (let page = 0; page < 1; page += 1) {
        const signatures = heliusRpcUrl()
          ? await withRpcRetry(() =>
              connection.getSignaturesForAddress(new PublicKey(wallet), {
                limit: SIGNATURE_LIMIT,
                ...(before ? { before } : {}),
              }),
            )
          : await getSignaturesForAddress(new PublicKey(wallet), {
              limit: SIGNATURE_LIMIT,
              ...(before ? { before } : {}),
            });
        if (signatures.length === 0) {
          break;
        }
        let hitSeen = false;
        for (const row of signatures) {
          if (state.seenSignatures.has(row.signature)) {
            hitSeen = true;
            break;
          }
          if (row.err) {
            state.seenSignatures.add(row.signature);
            continue;
          }
          pending.push({
            wallet,
            signature: row.signature,
            blockTime: row.blockTime ?? null,
          });
        }
        if (hitSeen || signatures.length < SIGNATURE_LIMIT) {
          break;
        }
        before = signatures.at(-1)?.signature;
      }
    } catch (error) {
      void redactSecrets(error instanceof Error ? error.message : "");
    }
  }

  if (!state.primed && !emitLive) {
    for (const row of pending) {
      state.seenSignatures.add(row.signature);
    }
    state.primed = true;
    return;
  }
  state.primed = true;

  await mapPool(pending.slice(0, 8), PARSE_CONCURRENCY, async (row) => {
    await ingestSignature(state, row.wallet, row.signature, row.blockTime);
  });
}

async function startLogSubscriptions(state: WatchState): Promise<void> {
  if (state.logSubs.length > 0) {
    return;
  }
  try {
    const connection = await sellAlertConnection();
    for (const wallet of state.identity.wallets) {
      const id = connection.onLogs(
        new PublicKey(wallet),
        (logs) => {
          if (logs.err) {
            state.seenSignatures.add(logs.signature);
            return;
          }
          void ingestSignature(state, wallet, logs.signature, null);
        },
        "confirmed",
      );
      state.logSubs.push({ connection, id });
    }
  } catch (error) {
    void redactSecrets(error instanceof Error ? error.message : "");
  }
}

async function stopLogSubscriptions(state: WatchState): Promise<void> {
  const subs = state.logSubs.splice(0, state.logSubs.length);
  for (const sub of subs) {
    try {
      await sub.connection.removeOnLogsListener(sub.id);
    } catch {
      // Websocket cleanup is best-effort.
    }
  }
}

function stopWatchIfIdle(state: WatchState): void {
  if (state.listeners.size > 0) {
    return;
  }
  if (Date.now() - state.lastUsedMs < WATCH_IDLE_MS) {
    return;
  }
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
  void stopLogSubscriptions(state);
  watches.delete(state.key);
}

async function getWatch(identity: WatchIdentity, primeOnly: boolean): Promise<WatchState> {
  const key = watchKey(identity.mint, identity.wallets);
  let state = watches.get(key);
  if (!state) {
    state = {
      key,
      identity,
      seenSignatures: new Set(),
      sells: [],
      primed: false,
      scanning: null,
      rescan: false,
      timer: null,
      logSubs: [],
      inFlight: new Set(),
      listeners: new Set(),
      lastUsedMs: Date.now(),
    };
    watches.set(key, state);
    await scanWatch(state, !primeOnly);
  } else {
    state.identity = identity;
    state.lastUsedMs = Date.now();
  }
  return state;
}

function ensureLiveLoop(state: WatchState): void {
  void startLogSubscriptions(state);
  if (state.timer) {
    return;
  }
  state.timer = setInterval(() => {
    void scanWatch(state, true).then(() => stopWatchIfIdle(state));
  }, SELL_ALERT_SCAN_INTERVAL_MS);
}

export function readyPayload(identity: WatchIdentity, cursor: string): SellAlertReady {
  return {
    mint: identity.mint,
    inputKind: identity.inputKind,
    poolAddress: identity.poolAddress,
    wallets: identity.wallets,
    cursor,
    targetLatencyMs: SELL_ALERT_TARGET_LATENCY_MS,
    heartbeatMs: SELL_ALERT_HEARTBEAT_MS,
  };
}

function cursorIsReplayable(state: WatchState, cursor: SellAlertCursor): boolean {
  if (cursor.kind === "ready" || cursor.kind === "heartbeat") {
    const ageMs = Date.now() - cursor.timestampUnix * 1000;
    return ageMs <= SELL_ALERT_BUFFER_MS;
  }
  if (state.sells.some((sell) => sell.cursor === cursor.raw)) {
    return true;
  }
  const oldest = state.sells[0];
  if (!oldest) {
    const ageMs = Date.now() - cursor.timestampUnix * 1000;
    return ageMs <= SELL_ALERT_BUFFER_MS;
  }
  return sellIsAfterCursor(
    {
      timestampUnix: oldest.timestampUnix,
      txHash: oldest.txHash,
      tradeId: oldest.tradeId,
    },
    cursor,
  ) || oldest.cursor === cursor.raw || cursor.timestampUnix >= oldest.timestampUnix;
}

export function sellsAfterCursor(
  sells: SellAlertEvent[],
  cursor: SellAlertCursor | null,
): SellAlertEvent[] {
  if (!cursor) {
    return sells;
  }
  return sells.filter((sell) =>
    sellIsAfterCursor(
      { timestampUnix: sell.timestampUnix, txHash: sell.txHash, tradeId: sell.tradeId },
      cursor,
    ),
  );
}

export async function pollSellAlerts(
  req: SellAlertRequest,
): Promise<DrydockResult<SellAlertPollValue>> {
  const deadline = startDeadline(10_000);
  const identity = await withDeadline(resolveSellAlertIdentity(req), deadline.remainingMs(), null);
  if (!identity) {
    return fail(
      "invalid-request",
      "Sell watch lookup ran out of time. Try again in a moment.",
      "address",
    );
  }
  if (!identity.ok) {
    return identity;
  }
  if (req.cursor) {
    const decoded = decodeSellCursor(req.cursor);
    if (!decoded) {
      return fail("invalid-request", "cursor is not a sell-alert cursor.", "cursor");
    }
  }
  const decoded = decodeSellCursor(req.cursor);
  const state = await withDeadline(
    getWatch(identity.value, true),
    deadline.remainingMs(),
    null,
  );
  if (!state) {
    return ok({
      mint: identity.value.mint,
      inputKind: identity.value.inputKind,
      poolAddress: identity.value.poolAddress,
      cursor: decoded?.raw ?? encodeReadyCursor(Math.floor(Date.now() / 1000)),
      changed: false,
      targetLatencyMs: SELL_ALERT_TARGET_LATENCY_MS,
      pollIntervalMs: SELL_ALERT_POLL_INTERVAL_MS,
      sells: [],
    });
  }
  await withDeadline(scanWatch(state, true), deadline.remainingMs(), undefined);
  const sells = sellsAfterCursor(state.sells, decoded);
  const cursor =
    sells.at(-1)?.cursor ??
    decoded?.raw ??
    encodeReadyCursor(Math.floor(Date.now() / 1000));
  return ok({
    mint: identity.value.mint,
    inputKind: identity.value.inputKind,
    poolAddress: identity.value.poolAddress,
    cursor,
    changed: sells.length > 0,
    targetLatencyMs: SELL_ALERT_TARGET_LATENCY_MS,
    pollIntervalMs: SELL_ALERT_POLL_INTERVAL_MS,
    sells,
  });
}

export interface SellAlertStreamHandle {
  identity: WatchIdentity;
  ready: SellAlertReady;
  replay: SellAlertEvent[];
  subscribe: (listener: (sell: SellAlertEvent) => void) => () => void;
}

export async function openSellAlertStream(
  req: SellAlertRequest,
): Promise<DrydockResult<SellAlertStreamHandle>> {
  const identity = await withDeadline(resolveSellAlertIdentity(req), 8_000, null);
  if (!identity) {
    return fail(
      "invalid-request",
      "Sell watch lookup ran out of time. Try again in a moment.",
      "address",
    );
  }
  if (!identity.ok) {
    return identity;
  }
  const requested = req.cursor?.trim() || undefined;
  const decoded = decodeSellCursor(requested);
  const state = await withDeadline(
    getWatch(identity.value, !decoded),
    6_000,
    null,
  );
  if (!state) {
    return fail(
      "invalid-request",
      "Sell watch scan ran out of time. Try again in a moment.",
      "address",
    );
  }
  ensureLiveLoop(state);

  const now = Math.floor(Date.now() / 1000);
  const resumeOk = Boolean(requested && decoded && cursorIsReplayable(state, decoded));
  let replay: SellAlertEvent[] = [];
  if (resumeOk && decoded) {
    await scanWatch(state, true);
    replay = sellsAfterCursor(state.sells, decoded);
  }
  const ready = readyPayload(
    identity.value,
    resumeOk ? (requested as string) : encodeReadyCursor(now),
  );

  return ok({
    identity: identity.value,
    ready,
    replay,
    subscribe(listener) {
      state.listeners.add(listener);
      state.lastUsedMs = Date.now();
      ensureLiveLoop(state);
      return () => {
        state.listeners.delete(listener);
        state.lastUsedMs = Date.now();
      };
    },
  });
}

export function formatSseEvent(event: string, id: string, data: unknown): string {
  return `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function resetSellAlertWatches(): void {
  for (const state of watches.values()) {
    if (state.timer) {
      clearInterval(state.timer);
    }
    void stopLogSubscriptions(state);
  }
  watches.clear();
}
