import { Connection } from "@solana/web3.js";
import {
  DEFAULT_MAINNET_RPC_URL,
  FALLBACK_MAINNET_RPC_URL,
  MAINNET_GENESIS_HASH,
} from "./constants";

let cachedConnection: Connection | null = null;
let cachedUrl: string | null = null;
let genesisChecked = false;
const verifiedMainnetUrls = new Set<string>();
let preferredUrl: string | null = null;

// Per-call RPC timeout. A slow or rate-limited endpoint must fail fast so the
// next endpoint can answer instead of stalling the whole request.
export const RPC_CALL_TIMEOUT_MS = 4_000;
const RPC_COOLDOWN_MS = 30_000;
const cooldownUntil = new Map<string, number>();

function markCooldown(url: string): void {
  cooldownUntil.set(url, Date.now() + RPC_COOLDOWN_MS);
}

function inCooldown(url: string): boolean {
  return (cooldownUntil.get(url) ?? 0) > Date.now();
}

function rpcLabel(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'rpc';
  }
}

const timingFetch: typeof fetch = async (input, init) => {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  let method = 'rpc';
  try {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    if (body && !Array.isArray(body) && typeof body.method === 'string') method = body.method;
    else if (Array.isArray(body)) method = 'batch';
  } catch {
    // Keep the generic label.
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_CALL_TIMEOUT_MS);
  const upstream = init?.signal;
  if (upstream) {
    if (upstream.aborted) controller.abort();
    else upstream.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    if (response.status === 429 || response.status >= 500) markCooldown(url);
    console.info(
      '[upstream] rpc ' + rpcLabel(url) + ' ' + method + ' ' + response.status + ' ' + (Date.now() - started) + 'ms',
    );
    return response;
  } catch (error) {
    markCooldown(url);
    console.info(
      '[upstream] rpc ' + rpcLabel(url) + ' ' + method + ' error ' + (Date.now() - started) + 'ms',
    );
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

function makeConnection(url: string): Connection {
  return new Connection(url, {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
    fetch: timingFetch,
  });
}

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
    // publicnode first: the public solana.com endpoints answer 429 to this
    // server, and each 429 used to cost seconds of internal client retries.
    FALLBACK_MAINNET_RPC_URL,
    DEFAULT_MAINNET_RPC_URL,
    "https://api.mainnet-beta.solana.com",
  ];
  return [...new Set(urls)];
}

export function mainnetRpcUrl(): string {
  return preferredUrl ?? mainnetRpcUrls()[0] ?? DEFAULT_MAINNET_RPC_URL;
}

export function getMainnetConnection(): Connection {
  const url = mainnetRpcUrl();
  if (!cachedConnection || cachedUrl !== url) {
    cachedConnection = makeConnection(url);
    cachedUrl = url;
    genesisChecked = verifiedMainnetUrls.has(url);
  }
  return cachedConnection;
}

function switchRpc(url: string): Connection {
  preferredUrl = url;
  cachedConnection = makeConnection(url);
  cachedUrl = url;
  genesisChecked = verifiedMainnetUrls.has(url);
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
  const all = mainnetRpcUrls();
  const healthy = all.filter((url) => !inCooldown(url));
  const urls = healthy.length > 0 ? [...healthy, ...all.filter((u) => inCooldown(u))] : all;
  let lastError: unknown;
  for (const url of urls) {
    try {
      const connection =
        cachedUrl === url && cachedConnection
          ? cachedConnection
          : switchRpc(url);
      if (!genesisChecked) {
        await assertMainnet(connection);
        if (cachedUrl) verifiedMainnetUrls.add(cachedUrl);
      }
      preferredUrl = url;
      return connection;
    } catch (error) {
      lastError = error;
      genesisChecked = false;
      markCooldown(url);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("No keyless mainnet RPC endpoint responded.");
}

export async function withRpcRetry<T>(
  work: () => Promise<T>,
  attempts = 2,
): Promise<T> {
  let lastError: unknown;
  const urls = mainnetRpcUrls();
  for (let i = 0; i < attempts; i += 1) {
    try {
      if (i > 0) {
        const healthy = urls.filter((url) => !inCooldown(url) && url !== cachedUrl);
        const next = healthy[0] ?? urls[i % urls.length];
        if (next) switchRpc(next);
      } else if (cachedUrl && inCooldown(cachedUrl)) {
        const healthy = urls.find((url) => !inCooldown(url));
        if (healthy && healthy !== cachedUrl) switchRpc(healthy);
      }
      await ensureMainnet();
      return await work();
    } catch (error) {
      lastError = error;
      const text = error instanceof Error ? error.message : String(error);
      if (text.includes("403")) {
        throw error;
      }
      const retryable =
        text.includes("429") ||
        text.includes("fetch failed") ||
        text.includes("503") ||
        text.toLowerCase().includes("too many requests") ||
        text.toLowerCase().includes("timeout");
      if (cachedUrl) markCooldown(cachedUrl);
      // A timed-out call already waited the full per-call timeout; retrying it
      // doubled upstream load exactly when the endpoint was slow.
      if (!retryable || i === attempts - 1) {
        throw error;
      }
      // Switching endpoints is the retry; only pause briefly.
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw lastError;
}

export function resetMainnetClient(): void {
  cachedConnection = null;
  cachedUrl = null;
  genesisChecked = false;
  verifiedMainnetUrls.clear();
  preferredUrl = null;
}

export async function fetchJson(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<{ status: number; body: unknown; retryAfterMs: number | null }> {
  const timeoutMs = init?.timeoutMs ?? 4_000;
  const startedAt = Date.now();
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // keep raw
  }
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
    console.info(
      '[upstream] http ' + host + ' ' + response.status + ' ' + (Date.now() - startedAt) + 'ms',
    );
    return {
      status: response.status,
      body,
      retryAfterMs: Number.isFinite(retryAfterMs) ? retryAfterMs : null,
    };
  } catch (error) {
    console.info('[upstream] http ' + host + ' error ' + (Date.now() - startedAt) + 'ms');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
