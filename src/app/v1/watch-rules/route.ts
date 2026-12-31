import type { DrydockResult } from "@/lib/drydock/contract";
import {
  WATCH_RULES_DISCLAIMER,
  WatchRuleError,
  evaluateWatchRules,
  type WatchRule,
  type WatchRulesRequest,
  type WatchRulesResponse,
} from "@/lib/watch-rules/index";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function jsonResult<T>(body: DrydockResult<T>) {
  return Response.json(body, { status: body.ok ? 200 : 400 });
}

export async function POST(request: Request) {
  let body: WatchRulesRequest | null = null;
  try {
    body = (await request.json()) as WatchRulesRequest;
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") {
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message: "JSON body is required" },
    });
  }
  try {
    const rules = collectRules(body);
    const results = evaluateWatchRules(rules, body.observations);
    return jsonResult<WatchRulesResponse>({
      ok: true,
      value: {
        disclaimer: WATCH_RULES_DISCLAIMER,
        fakeMoney: true,
        wallet: false,
        transactions: false,
        results,
      },
    });
  } catch (error) {
    const message =
      error instanceof WatchRuleError
        ? error.message
        : "Unable to evaluate watch rules.";
    return jsonResult({
      ok: false,
      error: { code: "invalid-request", message },
    });
  }
}

function collectRules(body: WatchRulesRequest): WatchRule[] {
  if (Array.isArray(body.rules) && body.rules.length > 0) {
    return body.rules;
  }
  if (body.rule) {
    return [body.rule];
  }
  throw new WatchRuleError("Provide rule or rules to evaluate.");
}
