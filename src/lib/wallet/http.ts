import "server-only";

import { NextResponse } from "next/server";
import { AUTH_BODY_LIMIT_BYTES } from "@/lib/wallet/constants";
import { AuthRequestError } from "@/lib/wallet/origin";
import { looksLikeSecretPaste } from "@/lib/wallet/phrase";

export function jsonError(status: number, error: string): NextResponse {
  return NextResponse.json({ error }, { status });
}

export function handleAuthError(error: unknown): NextResponse {
  if (error instanceof AuthRequestError) {
    return jsonError(error.status, error.message);
  }
  return jsonError(500, "auth unavailable");
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader) {
    const length = Number(lengthHeader);
    if (Number.isFinite(length) && length > AUTH_BODY_LIMIT_BYTES) {
      throw new AuthRequestError(413, "request too large");
    }
  }
  const text = await request.text();
  if (text.length > AUTH_BODY_LIMIT_BYTES) {
    throw new AuthRequestError(413, "request too large");
  }
  if (looksLikeSecretPaste(text)) {
    throw new AuthRequestError(400, "invalid request");
  }
  if (text.trim() === "") {
    throw new AuthRequestError(400, "invalid request");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AuthRequestError(400, "invalid request");
  }
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim() ?? "";
    if (first !== "") {
      return first;
    }
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}
