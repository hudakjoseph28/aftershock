import "server-only";

import { NextResponse } from "next/server";
import { AuthRequestError } from "@/lib/wallet/origin";
import { ChainError, isChainError } from "@/lib/chain/errors";

const MAX_BODY_BYTES = 16_384;

export function jsonError(error: unknown): NextResponse {
  if (isChainError(error)) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof AuthRequestError) {
    return NextResponse.json(
      { error: "This request was blocked.", code: "csrf" },
      { status: error.status },
    );
  }
  return NextResponse.json(
    { error: "The chain request could not be completed.", code: "chain_error" },
    { status: 500 },
  );
}

export { assertBrowserWrite as assertWriteOrigin } from "@/lib/wallet/csrf";

export async function readJsonBody(request: Request): Promise<unknown> {
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader && Number(lengthHeader) > MAX_BODY_BYTES) {
    throw new ChainError(413, "Request body is too large.", "body_too_large");
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new ChainError(413, "Request body is too large.", "body_too_large");
  }
  if (text.trim() === "") {
    throw new ChainError(400, "Request body is required.", "invalid_body");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ChainError(400, "Request body must be JSON.", "invalid_body");
  }
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  current.count += 1;
  if (current.count > limit) {
    throw new ChainError(429, "Too many requests. Wait a moment and try again.", "rate_limited");
  }
}

export function clientKey(request: Request, wallet?: string): string {
  if (wallet) {
    return `wallet:${wallet}`;
  }
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return `ip:${forwarded || "local"}`;
}
