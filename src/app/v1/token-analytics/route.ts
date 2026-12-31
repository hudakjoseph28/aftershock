import { jsonResult, readJson } from "@/lib/engine/http";
import {
  loadTokenAnalytics,
  type TokenAnalyticsRequest,
} from "@/lib/token-analytics";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const top = url.searchParams.get("topHolderLimit");
  const wallets = url.searchParams.get("walletLimit");
  const body: TokenAnalyticsRequest = {
    mint: url.searchParams.get("mint") ?? url.searchParams.get("address") ?? "",
    topHolderLimit: top ? Number(top) : undefined,
    walletLimit: wallets ? Number(wallets) : undefined,
  };
  return jsonResult(await loadTokenAnalytics(body));
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as TokenAnalyticsRequest | null;
  if (!body) {
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  return jsonResult(await loadTokenAnalytics(body));
}
