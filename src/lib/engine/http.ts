import { NextResponse } from "next/server";
import type { DrydockResult } from "@/lib/drydock/contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function jsonResult<T>(result: DrydockResult<T>): NextResponse {
  const status = result.ok
    ? 200
    : result.error.code === "quote-failure"
      ? 502
      : 400;
  return NextResponse.json(result, { status });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
