import { NextResponse } from "next/server";
import type { DrydockResult } from "@/lib/drydock/contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function jsonResult<T>(result: DrydockResult<T>): NextResponse {
  const status = result.ok
    ? 200
    : result.error.code === "quote-failure"
      ? 502
      : result.error.code === "rate-limited"
        ? 429
        : 400;
  const response = NextResponse.json(result, { status });
  if (!result.ok && result.error.code === "rate-limited") {
    const retryAfterMs =
      typeof result.error.retryAfterMs === "number" ? result.error.retryAfterMs : 2000;
    response.headers.set("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
    response.headers.set("Access-Control-Expose-Headers", "Retry-After");
  }
  return response;
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
