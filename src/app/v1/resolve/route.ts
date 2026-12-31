import { jsonResult, readJson } from "@/lib/engine/http";
import { resolveAddress } from "@/lib/live-token/resolve-api";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const address = url.searchParams.get("address") ?? "";
  return jsonResult(await resolveAddress({ address }));
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as { address?: string } | null;
  if (!body) {
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  return jsonResult(await resolveAddress({ address: body.address ?? "" }));
}
