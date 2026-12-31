import { enrichLiveToken } from "@/lib/live-token/load";
import { jsonResult, readJson } from "@/lib/engine/http";
import type { LoadLiveTokenRequest } from "@/lib/drydock/contract";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await readJson(request)) as LoadLiveTokenRequest | null;
  if (!body?.address) {
    return jsonResult({
      ok: false,
      error: {
        code: "invalid-request",
        message: "address is required",
        field: "address",
      },
    });
  }
  return jsonResult(await enrichLiveToken(body));
}
