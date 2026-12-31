import type { SafeSizeRequest } from "@/lib/safe-size/types";
import { runSafeSize, safeSizeHttpStatus } from "@/lib/safe-size/safe-size";

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function allowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  if (origin.startsWith("chrome-extension://")) return true;
  try {
    const url = new URL(origin);
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      return true;
    }
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

function corsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
  if (origin && allowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers.Vary = "Origin";
  }
  return headers;
}

function json(request: Request, body: unknown, status: number): Response {
  return Response.json(body, { status, headers: corsHeaders(request) });
}

export async function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as SafeSizeRequest | null;
  if (!body) {
    return json(
      request,
      {
        ok: false,
        error: { code: "invalid-request", message: "JSON body is required" },
      },
      400,
    );
  }
  const result = await runSafeSize(body);
  return json(request, result, safeSizeHttpStatus(result));
}
