import { NextResponse } from "next/server";
import { readJson } from "@/lib/engine/http";
import {
  loadWalletAnalytics,
  type WalletAnalyticsRequest,
} from "@/lib/wallet-analytics";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function walletsFromQuery(url: URL): string[] | undefined {
  const raw = url.searchParams.get("wallets");
  if (raw === null) return undefined;
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function jsonAnalytics(
  result: Awaited<ReturnType<typeof loadWalletAnalytics>>,
): NextResponse {
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const tradeLimit = url.searchParams.get("tradeLimit");
  const hopLimit = url.searchParams.get("hopLimit");
  const body: WalletAnalyticsRequest = {
    address: url.searchParams.get("address") ?? url.searchParams.get("mint") ?? "",
    wallets: walletsFromQuery(url),
    tradeLimit: tradeLimit ? Number(tradeLimit) : undefined,
    largeSellSol: url.searchParams.get("largeSellSol") ?? undefined,
    hopLimit: hopLimit ? Number(hopLimit) : undefined,
  };
  return jsonAnalytics(await loadWalletAnalytics(body));
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as WalletAnalyticsRequest | null;
  if (!body) {
    return jsonAnalytics({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  return jsonAnalytics(await loadWalletAnalytics(body));
}
