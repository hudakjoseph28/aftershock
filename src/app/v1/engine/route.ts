import { drydockEngine } from "@/lib/drydock/engine";
import { jsonResult } from "@/lib/engine/http";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET() {
  return jsonResult(await drydockEngine.getEngineInfo());
}
