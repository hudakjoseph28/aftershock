import { drydockEngine } from "@/lib/drydock/engine";
import { jsonResult } from "@/lib/engine/http";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ address: string }> },
) {
  const { address } = await context.params;
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor") ?? undefined;
  const interval = url.searchParams.get("candleIntervalSeconds");
  const limit = url.searchParams.get("candleLimit");
  return jsonResult(
    await drydockEngine.pollLiveToken({
      address: decodeURIComponent(address),
      cursor: cursor || undefined,
      candleIntervalSeconds: interval ? Number(interval) : undefined,
      candleLimit: limit ? Number(limit) : undefined,
    }),
  );
}
