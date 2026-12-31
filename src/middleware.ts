import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  applyCorsHeaders,
  corsPreflightResponse,
} from "@/lib/engine/cors";
import {
  consumeRateLimit,
  rateLimitClientKey,
  rateLimitResponse,
  shouldSkipRateLimit,
} from "@/lib/engine/rate-limit";

export const runtime = "nodejs";

export function middleware(request: NextRequest) {
  if (request.method === "OPTIONS") {
    return corsPreflightResponse(request);
  }

  if (!shouldSkipRateLimit(request)) {
    const limited = consumeRateLimit(rateLimitClientKey(request));
    if (!limited.ok) {
      return rateLimitResponse(request, limited.retryAfterMs);
    }
  }

  const response = NextResponse.next();
  applyCorsHeaders(response.headers, request);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = {
  matcher: ["/v1", "/v1/:path*"],
};
