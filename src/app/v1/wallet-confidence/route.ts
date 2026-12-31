import { jsonResult, readJson } from "@/lib/engine/http";
import { corsPreflight, withCors } from "@/lib/wallet-confidence/cors";
import {
  loadWalletConfidence,
  type WalletConfidenceRequest,
} from "@/lib/wallet-confidence";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function requestFromUrl(url: URL): WalletConfidenceRequest {
  return {
    address:
      url.searchParams.get("address") ?? url.searchParams.get("mint") ?? "",
    wallets: url.searchParams.get("wallets") ?? undefined,
  };
}

export async function OPTIONS(request: Request) {
  return corsPreflight(request);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  return withCors(request, jsonResult(await loadWalletConfidence(requestFromUrl(url))));
}

export async function POST(request: Request) {
  const body = (await readJson(request)) as WalletConfidenceRequest | null;
  if (!body) {
    return withCors(
      request,
      jsonResult({
        ok: false,
        error: { code: "invalid-request", message: "JSON body is required" },
      }),
    );
  }
  return withCors(request, jsonResult(await loadWalletConfidence(body)));
}
