import { jsonResult, readJson } from "@/lib/engine/http";
import {
  pollWalletWatch,
  watchWallets,
  type WalletWatchPollRequest,
  type WalletWatchRequest,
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

function requestFromUrl(url: URL): WalletWatchRequest {
  const follow = url.searchParams.get("followOnWindowSeconds");
  const limit = url.searchParams.get("tradeLimit");
  return {
    mint: url.searchParams.get("mint") ?? url.searchParams.get("address") ?? "",
    wallets: walletsFromQuery(url),
    followOnWindowSeconds: follow ? Number(follow) : undefined,
    tradeLimit: limit ? Number(limit) : undefined,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return jsonResult(await watchWallets(requestFromUrl(url)));
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as
    | (WalletWatchRequest & Partial<WalletWatchPollRequest>)
    | null;
  if (!body) {
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  if (body.cursor || body.sinceUnix !== undefined) {
    return jsonResult(await pollWalletWatch(body));
  }
  return jsonResult(await watchWallets(body));
}
