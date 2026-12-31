import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  applyCorsHeaders,
  corsPreflightResponse,
} from "@/lib/engine/cors";

export function middleware(request: NextRequest) {
  if (request.method === "OPTIONS") {
    return corsPreflightResponse(request);
  }
  const response = NextResponse.next();
  applyCorsHeaders(response.headers, request);
  return response;
}

export const config = {
  matcher: ["/v1", "/v1/:path*"],
};
