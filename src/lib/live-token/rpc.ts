import { Connection } from "@solana/web3.js";
import {
  DEFAULT_MAINNET_RPC_URL,
  FALLBACK_MAINNET_RPC_URL,
  MAINNET_GENESIS_HASH,
} from "./constants";

let cachedConnection: Connection | null = null;
let cachedUrl: string | null = null;
let genesisChecked = false;
let preferredUrl: string | null = null;

export function mainnetRpcUrls(): string[] {
  const configured = [
    process.env.SOLANA_MAINNET_RPC_URL,
    process.env.MAINNET_RPC_URL,
    process.env.SOLANA_RPC_URL,
  ]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  const urls = [
    ...configured,
    DEFAULT_MAINNET_RPC_URL,
    "https://api.mainnet-beta.solana.com",
    FALLBACK_MAINNET_RPC_URL,
  ];
  return [...new Set(urls)];
}

export function mainnetRpcUrl(): string {
  return preferredUrl ?? mainnetRpcUrls()[0] ?? DEFAULT_MAINNET_RPC_URL;
}

export function getMainnetConnection(): Connection {
  const url = mainnetRpcUrl();
  if (!cachedConnection || cachedUrl !== url) {
    cachedConnection = new Connection(url, "confirmed");
    cachedUrl = url;
    genesisChecked = false;
  }
  return cachedConnection;
}

function switchRpc(url: string): Connection {
  preferredUrl = url;
  cachedConnection = new Connection(url, "confirmed");
  cachedUrl = url;
  genesisChecked = false;
  return cachedConnection;
}

export async function assertMainnet(
  connection: Connection = getMainnetConnection(),
): Promise<string> {
  const hash = await connection.getGenesisHash();
  if (hash !== MAINNET_GENESIS_HASH) {
    throw new Error(
      `RPC genesis hash ${hash} is not Solana mainnet (${MAINNET_GENESIS_HASH}).`,
    );
  }
  genesisChecked = true;
  return hash;
}

export async function ensureMainnet(): Promise<Connection> {
  const urls = mainnetRpcUrls();
  let lastError: unknown;
  for (const url of urls) {
    try {
      const connection =
        cachedUrl === url && cachedConnection
          ? cachedConnection
          : switchRpc(url);
      if (!genesisChecked) {
        await assertMainnet(connection);
      }
      preferredUrl = url;
      return connection;
    } catch (error) {
      lastError = error;
      genesisChecked = false;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("No keyless mainnet RPC endpoint responded.");
}

export async function withRpcRetry<T>(
  work: () => Promise<T>,
  attempts = 4,
): Promise<T> {
  let lastError: unknown;
  const urls = mainnetRpcUrls();
  for (let i = 0; i < attempts; i += 1) {
    try {
      if (i > 0) {
        const next = urls[i % urls.length];
        if (next) switchRpc(next);
      }
      await ensureMainnet();
      return await work();
    } catch (error) {
      lastError = error;
      const text = error instanceof Error ? error.message : String(error);
      const retryable =
        text.includes("429") ||
        text.includes("fetch failed") ||
        text.includes("503") ||
        text.toLowerCase().includes("too many requests") ||
        text.toLowerCase().includes("timeout");
      if (!retryable || i === attempts - 1) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** i));
    }
  }
  throw lastError;
}

export function resetMainnetClient(): void {
  cachedConnection = null;
  cachedUrl = null;
  genesisChecked = false;
  preferredUrl = null;
}

export async function fetchJson(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<{ status: number; body: unknown; retryAfterMs: number | null }> {
  const timeoutMs = init?.timeoutMs ?? 8_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: init?.signal ?? controller.signal,
      headers: {
        accept: "application/json",
        "user-agent": "AftershockReadOnly/1.1",
        ...(init?.headers ?? {}),
      },
    });
    const retryAfter = response.headers.get("retry-after");
    const retryAfterMs = retryAfter ? Number(retryAfter) * 1000 : null;
    let body: unknown = null;
    const text = await response.text();
    if (text) {
      try {
        body = JSON.parse(text) as unknown;
      } catch {
        body = text;
      }
    }
    return {
      status: response.status,
      body,
      retryAfterMs: Number.isFinite(retryAfterMs) ? retryAfterMs : null,
    };
  } finally {
    clearTimeout(timer);
  }
}
