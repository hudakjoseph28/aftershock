import { NextResponse } from "next/server";
import type { DrydockResult } from "@/lib/drydock/contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function jsonResult<T>(result: DrydockResult<T>): NextResponse {
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
