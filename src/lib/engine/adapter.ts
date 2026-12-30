import type { DrydockEngine, DrydockResult } from "./contract";

function apiRoot(): string {
  const configured = process.env.NEXT_PUBLIC_DRYDOCK_API_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "") + "/v1/";
  if (typeof window !== "undefined") return "/v1/";
  const port = process.env.PORT || "3000";
  return `http://127.0.0.1:${port}/v1/`;
}

function httpEngine(): DrydockEngine {
  async function call<T>(
    path: string,
    body?: unknown,
  ): Promise<DrydockResult<T>> {
    try {
      const response = await fetch(apiRoot() + path, {
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
        ...(body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
      const data = await response.json();
      if (
        typeof data?.ok !== "boolean" ||
        (data.ok ? !data.value : !data.error?.message)
      ) {
        throw Error();
      }
      return data;
    } catch {
      return {
        ok: false,
        error: {
          code: "invalid-request",
          message: "Engine unavailable. Retry in a moment.",
        },
      };
    }
  }
  const live = (address: string) => "live/" + encodeURIComponent(address);
  return {
    getEngineInfo: () => call("engine"),
    listPresets: (req) =>
      call("presets" + (req?.role ? "?role=" + req.role : "")),
    quoteTrade: (req) => call("quote", req),
    runScenario: (req) => call("scenario", req),
    loadLiveToken: (req) => call("live/load", req),
    pollLiveToken: (req) => {
      const params = new URLSearchParams();
      if (req.cursor) params.set("cursor", req.cursor);
      if (req.candleIntervalSeconds)
        params.set("candleIntervalSeconds", String(req.candleIntervalSeconds));
      if (req.candleLimit) params.set("candleLimit", String(req.candleLimit));
      const query = params.toString();
      return call(live(req.address) + (query ? "?" + query : ""));
    },
    async subscribeLiveToken(req, receive) {
      const events = new EventSource(
        apiRoot() +
          live(req.address) +
          "/subscribe?intervalMs=" +
          (req.intervalMs ?? 15000),
      );
      events.onmessage = (e) => receive(JSON.parse(e.data));
      return { ok: true, value: { unsubscribe: () => events.close() } };
    },
    impactPreview: (req) => call("impact-preview", req),
    compareExitPaths: (req) => call("compare-exit-paths", req),
  };
}

const engine = httpEngine();

export function getDrydockEngine(): DrydockEngine {
  return engine;
}
