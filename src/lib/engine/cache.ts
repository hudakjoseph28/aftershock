import {
  CORE_SNAPSHOT_CACHE_MS,
  RESOLVE_CACHE_MS,
} from "@/lib/live-token/constants";

/**
 * Hosting cache TTLs. These match the existing in-process caches:
 * resolve stays 10 minutes, live load stays 15 seconds.
 */
export const HOST_RESOLVE_CACHE_MS = RESOLVE_CACHE_MS;
export const HOST_LOAD_CACHE_MS = CORE_SNAPSHOT_CACHE_MS;

interface TtlEntry<T> {
  at: number;
  value: T;
}

export interface TtlCache<T> {
  ttlMs: number;
  get(key: string, nowMs?: number): T | undefined;
  set(key: string, value: T, nowMs?: number): void;
  clear(): void;
}

export function createTtlCache<T>(ttlMs: number): TtlCache<T> {
  const store = new Map<string, TtlEntry<T>>();
  return {
    ttlMs,
    get(key: string, nowMs = Date.now()): T | undefined {
      const hit = store.get(key);
      if (!hit) {
        return undefined;
      }
      if (nowMs - hit.at >= ttlMs) {
        store.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: T, nowMs = Date.now()): void {
      store.set(key, { at: nowMs, value });
    },
    clear(): void {
      store.clear();
    },
  };
}

export const resolveHostCache = createTtlCache<unknown>(HOST_RESOLVE_CACHE_MS);
export const loadHostCache = createTtlCache<unknown>(HOST_LOAD_CACHE_MS);

export function clearHostCaches(): void {
  resolveHostCache.clear();
  loadHostCache.clear();
}
