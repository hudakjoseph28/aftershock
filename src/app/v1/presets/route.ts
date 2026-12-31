import { drydockEngine } from "@/lib/drydock/engine";
import { jsonResult } from "@/lib/engine/http";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const role = new URL(request.url).searchParams.get("role");
  return jsonResult(
    await drydockEngine.listPresets(
      role === "rehearsal" || role === "compare" ? { role } : undefined,
    ),
  );
}
