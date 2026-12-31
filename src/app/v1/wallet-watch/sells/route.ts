import { jsonResult, readJson } from "@/lib/engine/http";
import {
  pollSellAlerts,
  type SellAlertRequest,
} from "@/lib/wallet-watch/sells";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function walletsFromQuery(url: URL): string[] {
  const raw = url.searchParams.get("wallets") ?? "";
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return jsonResult(
    await pollSellAlerts({
      address: url.searchParams.get("address") ?? undefined,
      mint: url.searchParams.get("mint") ?? undefined,
      wallets: walletsFromQuery(url),
      cursor: url.searchParams.get("cursor") ?? undefined,
    }),
  );
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as SellAlertRequest | null;
  if (!body) {
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  return jsonResult(await pollSellAlerts(body));
}
