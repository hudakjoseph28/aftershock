import { jsonResult, readJson } from "@/lib/engine/http";
import {
  pollWalletWatch,
  type WalletWatchPollRequest,
} from "@/lib/wallet-watch";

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
  const since = url.searchParams.get("sinceUnix") ?? url.searchParams.get("since");
  const follow = url.searchParams.get("followOnWindowSeconds");
  const limit = url.searchParams.get("tradeLimit");
  const body: WalletWatchPollRequest = {
    mint: url.searchParams.get("mint") ?? url.searchParams.get("address") ?? "",
    wallets: walletsFromQuery(url),
    cursor: url.searchParams.get("cursor") ?? undefined,
    sinceUnix: since ? Number(since) : undefined,
    followOnWindowSeconds: follow ? Number(follow) : undefined,
    tradeLimit: limit ? Number(limit) : undefined,
  };
  return jsonResult(await pollWalletWatch(body));
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as WalletWatchPollRequest | null;
  if (!body) {
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  return jsonResult(await pollWalletWatch(body));
}
