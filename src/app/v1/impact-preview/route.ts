import { drydockEngine } from "@/lib/drydock/engine";
import { jsonResult, readJson } from "@/lib/engine/http";
import type { ImpactPreviewRequest } from "@/lib/drydock/contract";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await readJson(request)) as ImpactPreviewRequest | null;
  if (!body) {
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  return jsonResult(await drydockEngine.impactPreview(body));
}
