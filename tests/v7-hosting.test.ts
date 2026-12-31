import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { GET as getHealth } from "../src/app/v1/health/route";
import {
  HOST_LOAD_CACHE_MS,
  HOST_RESOLVE_CACHE_MS,
  createTtlCache,
} from "../src/lib/engine/cache";
import { aftershockConfig } from "../src/lib/engine/config";
import {
  corsHeadersForRequest,
  corsPreflightResponse,
  isAllowedCorsOrigin,
} from "../src/lib/engine/cors";
import {
  consumeRateLimit,
  peekRateLimit,
  rateLimitClientKey,
  rateLimitResponse,
  resetRateLimit,
  retryAfterSeconds,
} from "../src/lib/engine/rate-limit";
import {
  CORE_SNAPSHOT_CACHE_MS,
  RESOLVE_CACHE_MS,
} from "../src/lib/live-token/constants";

const EXTENSION_ORIGIN = "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef";
const HOSTED_ORIGIN = "https://hosted.aftershock.example";
const FOREIGN_ORIGIN = "https://evil.example";

const originalEnv = {
  CORS_ALLOWED_ORIGINS: process.env.CORS_ALLOWED_ORIGINS,
  APP_URL: process.env.APP_URL,
  RATE_LIMIT_WINDOW_MS: process.env.RATE_LIMIT_WINDOW_MS,
  RATE_LIMIT_MAX: process.env.RATE_LIMIT_MAX,
  PORT: process.env.PORT,
  HELIUS_API_KEY: process.env.HELIUS_API_KEY,
  SOLANA_RPC_URL: process.env.SOLANA_RPC_URL,
};

function restoreEnv(): void {
  for (const [name, value] of Object.entries(originalEnv)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
}

function request(
  path: string,
  init: {
    method?: string;
    origin?: string;
    ip?: string;
    extraHeaders?: Record<string, string>;
  } = {},
) {
  const headers = new Headers(init.extraHeaders);
  if (init.origin) {
    headers.set("origin", init.origin);
  }
  if (init.ip) {
    headers.set("x-forwarded-for", init.ip);
  }
  return new Request(`http://localhost:3000${path}`, {
    method: init.method ?? "GET",
    headers,
  });
}

afterEach(() => {
  restoreEnv();
  resetRateLimit();
});

describe("v7 env-only config", () => {
  it("reads hosting config from process env and keeps documented defaults", () => {
    delete process.env.RATE_LIMIT_WINDOW_MS;
    delete process.env.RATE_LIMIT_MAX;
    delete process.env.PORT;
    delete process.env.CORS_ALLOWED_ORIGINS;
    delete process.env.APP_URL;
    delete process.env.HELIUS_API_KEY;
    delete process.env.SOLANA_RPC_URL;

    const defaults = aftershockConfig();
    assert.equal(defaults.rateLimitWindowMs, 60_000);
    assert.equal(defaults.rateLimitMax, 120);
    assert.equal(defaults.port, 3000);
    assert.equal(defaults.heliusApiKey, null);
    assert.equal(defaults.solanaRpcUrl, null);
    assert.deepEqual(defaults.corsAllowedOrigins, []);
    assert.equal(defaults.appUrl, null);

    process.env.CORS_ALLOWED_ORIGINS = `${HOSTED_ORIGIN}, https://other.example/app`;
    process.env.APP_URL = "https://app.example/path";
    process.env.RATE_LIMIT_WINDOW_MS = "1500";
    process.env.RATE_LIMIT_MAX = "3";
    process.env.PORT = "4010";
    process.env.HELIUS_API_KEY = "server-only-key";
    process.env.SOLANA_RPC_URL = "https://rpc.example";

    const configured = aftershockConfig();
    assert.deepEqual(configured.corsAllowedOrigins, [
      HOSTED_ORIGIN,
      "https://other.example",
    ]);
    assert.equal(configured.appUrl, "https://app.example");
    assert.equal(configured.rateLimitWindowMs, 1500);
    assert.equal(configured.rateLimitMax, 3);
    assert.equal(configured.port, 4010);
    assert.equal(configured.heliusApiKey, "server-only-key");
    assert.equal(configured.solanaRpcUrl, "https://rpc.example");
  });
});

describe("v7 CORS allowlist", () => {
  it("allows chrome-extension origins and CORS_ALLOWED_ORIGINS from env", () => {
    process.env.CORS_ALLOWED_ORIGINS = HOSTED_ORIGIN;
    const req = request("/v1/health", { origin: HOSTED_ORIGIN });
    assert.equal(isAllowedCorsOrigin(EXTENSION_ORIGIN, req), true);
    assert.equal(isAllowedCorsOrigin(HOSTED_ORIGIN, req), true);
    assert.equal(isAllowedCorsOrigin("http://localhost:3000", req), true);
    assert.equal(isAllowedCorsOrigin(FOREIGN_ORIGIN, req), false);
  });

  it("allows APP_URL when set and does not hardcode a public site", () => {
    delete process.env.CORS_ALLOWED_ORIGINS;
    process.env.APP_URL = HOSTED_ORIGIN;
    const req = request("/v1/engine", { origin: HOSTED_ORIGIN });
    assert.equal(isAllowedCorsOrigin(HOSTED_ORIGIN, req), true);
    assert.equal(isAllowedCorsOrigin(FOREIGN_ORIGIN, req), false);
  });

  it("answers extension preflight with Last-Event-ID allowed", async () => {
    const response = corsPreflightResponse(
      request("/v1/what-if", {
        method: "OPTIONS",
        origin: EXTENSION_ORIGIN,
        extraHeaders: {
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      }),
    );
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), EXTENSION_ORIGIN);
    assert.equal(response.headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS");
    assert.equal(
      response.headers.get("Access-Control-Allow-Headers"),
      "Content-Type, Last-Event-ID",
    );
    assert.equal(response.headers.get("Vary"), "Origin");
    assert.equal(await response.text(), "");
  });

  it("echoes a hosted-site origin from env and rejects a foreign origin", () => {
    process.env.CORS_ALLOWED_ORIGINS = HOSTED_ORIGIN;
    const allowed = corsHeadersForRequest(
      request("/v1/engine", { origin: HOSTED_ORIGIN }),
    );
    assert.equal(allowed.get("Access-Control-Allow-Origin"), HOSTED_ORIGIN);

    const denied = corsPreflightResponse(
      request("/v1/quote", { method: "OPTIONS", origin: FOREIGN_ORIGIN }),
    );
    assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
  });
});

describe("v7 health", () => {
  it("returns liveness without a chain read", async () => {
    const response = await getHealth();
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body, {
      ok: true,
      value: {
        status: "ok",
        contractVersion: "1.2.0",
        readOnly: true,
      },
    });
  });
});

describe("v7 rate limit", () => {
  it("caps each IP and returns the contract 429 shape", async () => {
    process.env.RATE_LIMIT_MAX = "2";
    process.env.RATE_LIMIT_WINDOW_MS = "60000";
    resetRateLimit();

    const first = request("/v1/engine", { ip: "203.0.113.10", origin: EXTENSION_ORIGIN });
    const second = request("/v1/engine", { ip: "203.0.113.10", origin: EXTENSION_ORIGIN });
    const third = request("/v1/engine", { ip: "203.0.113.10", origin: EXTENSION_ORIGIN });
    const otherIp = request("/v1/engine", { ip: "203.0.113.11", origin: EXTENSION_ORIGIN });

    assert.equal(consumeRateLimit(rateLimitClientKey(first)).ok, true);
    assert.equal(consumeRateLimit(rateLimitClientKey(second)).ok, true);
    const hit = consumeRateLimit(rateLimitClientKey(third));
    assert.equal(hit.ok, false);
    if (hit.ok) return;
    assert.ok(hit.retryAfterMs > 0);
    assert.equal(consumeRateLimit(rateLimitClientKey(otherIp)).ok, true);
    assert.equal(peekRateLimit(rateLimitClientKey(third)).ok, false);

    const response = rateLimitResponse(third, hit.retryAfterMs);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), String(retryAfterSeconds(hit.retryAfterMs)));
    assert.equal(response.headers.get("Access-Control-Expose-Headers"), "Retry-After");
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), EXTENSION_ORIGIN);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.error.code, "rate-limited");
    assert.equal(
      body.error.message,
      "Too many requests. Retry after the indicated delay.",
    );
    assert.equal(typeof body.error.retryAfterMs, "number");
  });
});

describe("v7 cache TTLs", () => {
  it("keeps the 10 minute resolve cache and 15 second load cache", () => {
    assert.equal(RESOLVE_CACHE_MS, 600_000);
    assert.equal(CORE_SNAPSHOT_CACHE_MS, 15_000);
    assert.equal(HOST_RESOLVE_CACHE_MS, 600_000);
    assert.equal(HOST_LOAD_CACHE_MS, 15_000);

    const resolveCache = createTtlCache<string>(HOST_RESOLVE_CACHE_MS);
    const loadCache = createTtlCache<string>(HOST_LOAD_CACHE_MS);
    resolveCache.set("mint", "resolved", 1_000);
    loadCache.set("mint", "loaded", 1_000);
    assert.equal(resolveCache.get("mint", 1_000 + 599_999), "resolved");
    assert.equal(resolveCache.get("mint", 1_000 + 600_000), undefined);
    assert.equal(loadCache.get("mint", 1_000 + 14_999), "loaded");
    assert.equal(loadCache.get("mint", 1_000 + 15_000), undefined);
  });
});
