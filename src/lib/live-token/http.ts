import { fetchJson } from "./rpc";

export async function fetchJsonRetry(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
  attempts = 2,
): Promise<{ status: number; body: unknown; retryAfterMs: number | null }> {
  let last: { status: number; body: unknown; retryAfterMs: number | null } | null =
    null;
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetchJson(url, { timeoutMs: 4_000, ...init });
      last = response;
      if (response.status !== 429 && response.status < 500) {
        return response;
      }
      const wait =
        response.retryAfterMs && response.retryAfterMs > 0
          ? Math.min(response.retryAfterMs, 1_000)
          : 300 * 2 ** i;
      await new Promise((resolve) => setTimeout(resolve, wait));
    } catch (error) {
      lastError = error;
      if (i === attempts - 1) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** i));
    }
  }
  if (last) {
    return last;
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("HTTP read failed.");
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function asNumber(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}
