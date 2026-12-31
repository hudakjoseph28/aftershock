import { aftershockConfig } from "./config";
import { corsHeadersForRequest } from "./cors";

export const RATE_LIMIT_MESSAGE =
  "Too many requests. Retry after the indicated delay.";

interface Bucket {
  windowStart: number;
  count: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitOk {
  ok: true;
}

export interface RateLimitHit {
  ok: false;
  retryAfterMs: number;
}

export type RateLimitResult = RateLimitOk | RateLimitHit;

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }
  return "unknown";
}

export function rateLimitClientKey(request: Request): string {
  return `ip:${clientIp(request)}`;
}

function currentBucket(key: string, nowMs: number, windowMs: number): Bucket {
  const existing = buckets.get(key);
  if (!existing || nowMs - existing.windowStart >= windowMs) {
    const fresh = { windowStart: nowMs, count: 0 };
    buckets.set(key, fresh);
    return fresh;
  }
  return existing;
}

function retryAfterMs(bucket: Bucket, nowMs: number, windowMs: number): number {
  return Math.max(1, windowMs - (nowMs - bucket.windowStart));
}

export function consumeRateLimit(
  key: string,
  nowMs = Date.now(),
): RateLimitResult {
  const { rateLimitWindowMs, rateLimitMax } = aftershockConfig();
  const bucket = currentBucket(key, nowMs, rateLimitWindowMs);
  if (bucket.count >= rateLimitMax) {
    return { ok: false, retryAfterMs: retryAfterMs(bucket, nowMs, rateLimitWindowMs) };
  }
  bucket.count += 1;
  return { ok: true };
}

export function peekRateLimit(
  key: string,
  nowMs = Date.now(),
): RateLimitResult {
  const { rateLimitWindowMs, rateLimitMax } = aftershockConfig();
  const bucket = buckets.get(key);
  if (!bucket || nowMs - bucket.windowStart >= rateLimitWindowMs) {
    return { ok: true };
  }
  if (bucket.count >= rateLimitMax) {
    return { ok: false, retryAfterMs: retryAfterMs(bucket, nowMs, rateLimitWindowMs) };
  }
  return { ok: true };
}

export function rateLimitError(retryAfterMsValue: number): {
  ok: false;
  error: { code: "rate-limited"; message: string; retryAfterMs: number };
} {
  return {
    ok: false,
    error: {
      code: "rate-limited",
      message: RATE_LIMIT_MESSAGE,
      retryAfterMs: retryAfterMsValue,
    },
  };
}

export function retryAfterSeconds(retryAfterMsValue: number): number {
  return Math.max(1, Math.ceil(retryAfterMsValue / 1000));
}

export function applyRateLimitHeaders(
  headers: Headers,
  retryAfterMsValue: number,
): void {
  headers.set("Retry-After", String(retryAfterSeconds(retryAfterMsValue)));
  headers.set("Access-Control-Expose-Headers", "Retry-After");
}

export function rateLimitResponse(
  request: Request,
  retryAfterMsValue: number,
): Response {
  const headers = corsHeadersForRequest(request);
  applyRateLimitHeaders(headers, retryAfterMsValue);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(rateLimitError(retryAfterMsValue)), {
    status: 429,
    headers,
  });
}

export function shouldSkipRateLimit(request: Request): boolean {
  if (request.method === "OPTIONS") {
    return true;
  }
  const path = new URL(request.url).pathname;
  return request.method === "GET" && path === "/v1/health";
}

export function resetRateLimit(): void {
  buckets.clear();
}
