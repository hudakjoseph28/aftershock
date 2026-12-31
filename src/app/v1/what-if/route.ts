import type { WhatIfRequest } from "@/lib/what-if/types";
import { runWhatIf, whatIfHttpStatus } from "@/lib/what-if/what-if";
import { corsHeadersForRequest, corsPreflightResponse } from "@/lib/engine/cors";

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

function json(request: Request, body: unknown, status: number): Response {
  const headers = corsHeadersForRequest(request);
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

export async function OPTIONS(request: Request) {
  return corsPreflightResponse(request);
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as WhatIfRequest | null;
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
  const result = await runWhatIf(body);
  return json(request, result, whatIfHttpStatus(result));
}
