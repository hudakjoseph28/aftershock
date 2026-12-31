import {
  Connection,
  type ConfirmedSignatureInfo,
  type PublicKey,
  type SignaturesForAddressOptions,
} from "@solana/web3.js";
import {
  DEFAULT_MAINNET_RPC_URL,
  FALLBACK_MAINNET_RPC_URL,
  MAINNET_GENESIS_HASH,
} from "./constants";
import { readFreshCache, writeCache } from "./cache";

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
  const timeoutMs =
    method === 'getSignaturesForAddress' ? 6_000 : RPC_CALL_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
  const ordered = healthy.length > 0 ? [...healthy, ...all.filter((u) => inCooldown(u))] : all;
  // Keep the endpoint that just answered. Falling back to the first URL on
  // every call sent indexed retries straight back to publicnode.
  const urls =
    preferredUrl && ordered.includes(preferredUrl)
      ? [preferredUrl, ...ordered.filter((url) => url !== preferredUrl)]
      : ordered;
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
  const maxAttempts = Math.max(attempts, urls.length);
  for (let i = 0; i < maxAttempts; i += 1) {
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
      // publicnode rejects indexed methods such as getProgramAccounts with 403.
      // Other keyless endpoints still answer those reads, so switch instead of
      // treating the mint as having no DBC pool.
      const retryable =
        text.includes("403") ||
        text.includes("429") ||
        text.includes("fetch failed") ||
        text.includes("503") ||
        text.toLowerCase().includes("too many requests") ||
        text.toLowerCase().includes("indexed requests");
      const indexedDenied =
        text.includes("403") || text.toLowerCase().includes("indexed requests");
      const timedOut =
        text.toLowerCase().includes("timeout") ||
        text.toLowerCase().includes("abort");
      // A 403 means this endpoint refuses that method, not that it is down.
      // publicnode still serves account reads. Signature history on publicnode
      // can return an empty list, so those reads use getSignaturesForAddress.
      if (cachedUrl && !indexedDenied && !timedOut) markCooldown(cachedUrl);
      // A timed-out call already waited the full per-call timeout; retrying it
      // doubled upstream load exactly when the endpoint was slow.
      const endpointFailover = retryable && !timedOut;
      const limit = endpointFailover ? Math.max(attempts, urls.length) : attempts;
      if (!retryable || timedOut || i === limit - 1) {
        throw error;
      }
      // Switching endpoints is the retry; pause a bit longer on 429 so the
      // next keyless endpoint is not hit in the same rate-limit window.
      const pauseMs = text.includes("429") || text.toLowerCase().includes("too many requests")
        ? 400
        : 150;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }
  throw lastError;
}

function signatureRpcUrls(): string[] {
  const urls = mainnetRpcUrls();
  return [
    ...urls.filter((url) => !url.includes("publicnode")),
    ...urls.filter((url) => url.includes("publicnode")),
  ];
}

export function indexedRpcAvailable(): boolean {
  return mainnetRpcUrls().some(
    (url) => !url.includes("publicnode") && !inCooldown(url),
  );
}

/**
 * publicnode rejects getMultipleAccounts, getTokenLargestAccounts, and
 * getProgramAccounts with 403 after several seconds. Prefer the other keyless
 * endpoints, and fail immediately when those are cooling down so a holder
 * lookup can keep the RugCheck list instead of missing the route budget.
 */
export async function withIndexedRpcRetry<T>(work: () => Promise<T>): Promise<T> {
  const urls = [
    ...mainnetRpcUrls().filter((url) => !url.includes("publicnode")),
    ...mainnetRpcUrls().filter((url) => url.includes("publicnode")),
  ];
  const resumeUrl = preferredUrl;
  let lastError: unknown;
  try {
    for (const url of urls) {
      const publicnode = url.includes("publicnode");
      if (!publicnode && inCooldown(url)) continue;
      if (publicnode) {
        throw new Error("Indexed RPC is unavailable on the current endpoints.");
      }
      try {
        switchRpc(url);
        await ensureMainnet();
        if (mainnetRpcUrl().includes("publicnode")) {
          continue;
        }
        return await work();
      } catch (error) {
        lastError = error;
        const text = error instanceof Error ? error.message : String(error);
        const timedOut =
          text.toLowerCase().includes("timeout") ||
          text.toLowerCase().includes("abort");
        if (!timedOut && cachedUrl && !cachedUrl.includes("publicnode")) {
          markCooldown(cachedUrl);
        }
      }
    }
  } finally {
    if (resumeUrl) switchRpc(resumeUrl);
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Indexed RPC read failed.");
}

/**
 * publicnode answers getSignaturesForAddress with HTTP 200 and an empty list
 * for wallets that other endpoints still have history for. Prefer the other
 * keyless endpoints, and only accept an empty list after those fail or agree.
 */
async function signatureConnection(url: string): Promise<Connection> {
  const connection =
    cachedUrl === url && cachedConnection ? cachedConnection : switchRpc(url);
  if (!verifiedMainnetUrls.has(url)) {
    await assertMainnet(connection);
    verifiedMainnetUrls.add(url);
  }
  preferredUrl = url;
  return connection;
}

let signatureQueue: Promise<void> = Promise.resolve();

async function readSignaturesUnqueued(
  address: PublicKey,
  options?: SignaturesForAddressOptions,
): Promise<ConfirmedSignatureInfo[]> {
  const urls = signatureRpcUrls();
  const resumeUrl = preferredUrl;
  let lastError: unknown;
  // publicnode can answer HTTP 200 with an empty list. A 429 on the other
  // keyless endpoints must not make that empty page look like a complete history.
  // Pin each attempt to the selected URL. ensureMainnet() failovers a 429
  // genesis check onto publicnode and then skips the signature read.
  try {
    for (let round = 0; round < 2; round += 1) {
      if (round > 0) {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      for (const url of urls) {
        const publicnode = url.includes("publicnode");
        if (
          !publicnode &&
          inCooldown(url) &&
          urls.some(
            (other) =>
              !other.includes("publicnode") && other !== url && !inCooldown(other),
          )
        ) {
          continue;
        }
        try {
          const connection = await signatureConnection(url);
          const rows = await connection.getSignaturesForAddress(address, options);
          if (rows.length > 0) {
            return rows;
          }
          if (!publicnode) {
            return rows;
          }
        } catch (error) {
          lastError = error;
          const text = error instanceof Error ? error.message : String(error);
          const timedOut =
            text.toLowerCase().includes("timeout") ||
            text.toLowerCase().includes("abort");
          if (!timedOut) markCooldown(url);
        }
      }
    }
  } finally {
    if (resumeUrl) switchRpc(resumeUrl);
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Signature history read failed.");
}

export async function getSignaturesForAddress(
  address: PublicKey,
  options?: SignaturesForAddressOptions,
): Promise<ConfirmedSignatureInfo[]> {
  const cacheKey = `sigs:${address.toBase58()}:${options?.limit ?? 1000}:${options?.before ?? ""}`;
  const cached = readFreshCache<ConfirmedSignatureInfo[]>(cacheKey, 60_000);
  if (cached) return cached.value;
  const run = signatureQueue.then(() => readSignaturesUnqueued(address, options));
  signatureQueue = run.then(
    () => undefined,
    () => undefined,
  );
  const rows = await run;
  if (rows.length > 0) {
    writeCache(cacheKey, rows, "rpc-signatures");
  }
  return rows;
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
