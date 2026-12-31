import { enrichLiveToken } from "@/lib/live-token/load";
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
  const interval = url.searchParams.get("candleIntervalSeconds");
  const limit = url.searchParams.get("candleLimit");
  return jsonResult(
    await enrichLiveToken({
      address: decodeURIComponent(address),
      candleIntervalSeconds: interval ? Number(interval) : undefined,
      candleLimit: limit ? Number(limit) : undefined,
    }),
  );
}
