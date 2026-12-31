import { drydockEngine } from "@/lib/drydock/engine";
import { jsonResult, readJson } from "@/lib/engine/http";
import { startSampleWarmup } from "@/lib/live-token/load";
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
  startSampleWarmup();
  return jsonResult(await drydockEngine.loadLiveToken(body));
}
