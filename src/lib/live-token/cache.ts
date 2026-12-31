import type { CachedSection } from "./types";

const globalStore = globalThis as typeof globalThis & {
  __aftershockLiveTokenCache?: Map<string, CachedSection<unknown>>;
};
const store =
  globalStore.__aftershockLiveTokenCache ??
  new Map<string, CachedSection<unknown>>();
globalStore.__aftershockLiveTokenCache = store;

export function readCache<T>(
  key: string,
  maxAgeMs: number,
  nowMs = Date.now(),
): CachedSection<T> | null {
  const hit = store.get(key) as CachedSection<T> | undefined;
  if (!hit) {
    return null;
  }
  if (nowMs - hit.fetchedAtUnix * 1000 > maxAgeMs) {
    return hit;
  }
  return hit;
}

export function readFreshCache<T>(
  key: string,
  maxAgeMs: number,
  nowMs = Date.now(),
): CachedSection<T> | null {
  const hit = store.get(key) as CachedSection<T> | undefined;
  if (!hit) {
    return null;
  }
  if (nowMs - hit.fetchedAtUnix * 1000 > maxAgeMs) {
    return null;
  }
  return hit;
}

export function writeCache<T>(
  key: string,
  value: T,
  source: string,
  fetchedAtUnix = Math.floor(Date.now() / 1000),
): CachedSection<T> {
  const entry = { value, fetchedAtUnix, source };
  store.set(key, entry);
  return entry;
}

export function clearLiveTokenCache(): void {
  store.clear();
}
