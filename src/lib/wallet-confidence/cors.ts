import { NextResponse } from "next/server";
import {
  applyCorsHeaders,
  corsHeadersForRequest,
  corsPreflightResponse,
} from "@/lib/engine/cors";

export function corsHeaders(request: Request): HeadersInit {
  const headers: Record<string, string> = {};
  corsHeadersForRequest(request).forEach((value, key) => {
    headers[key] = value;
  });
  return headers;
}

export function withCors(request: Request, response: NextResponse): NextResponse {
  applyCorsHeaders(response.headers, request);
  return response;
}

export function corsPreflight(request: Request): NextResponse {
  const preflight = corsPreflightResponse(request);
  return new NextResponse(null, {
    status: preflight.status,
    headers: preflight.headers,
  });
}
