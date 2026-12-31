import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  corsHeadersForRequest,
  corsOriginFromHeader,
  corsPreflightResponse,
  isAllowedCorsOrigin,
} from "../src/lib/engine/cors";

const EXTENSION_ORIGIN = "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef";
const WEBSITE_ORIGIN = "http://localhost:3000";
const FOREIGN_ORIGIN = "https://evil.example";

function request(
  path: string,
  init: { method?: string; origin?: string; extraHeaders?: Record<string, string> } = {},
) {
  const headers = new Headers(init.extraHeaders);
  if (init.origin) {
    headers.set("origin", init.origin);
  }
  return new Request(`http://localhost:3000${path}`, {
    method: init.method ?? "GET",
    headers,
  });
}

describe("v6 CORS origins", () => {
  it("normalizes chrome-extension origins even when URL.origin is opaque", () => {
    assert.equal(corsOriginFromHeader(EXTENSION_ORIGIN), EXTENSION_ORIGIN);
    assert.equal(new URL(EXTENSION_ORIGIN).origin, "null");
  });

  it("allows chrome-extension and the current website origin", () => {
    const req = request("/v1/engine", { origin: WEBSITE_ORIGIN });
    assert.equal(isAllowedCorsOrigin(EXTENSION_ORIGIN, req), true);
    assert.equal(isAllowedCorsOrigin(WEBSITE_ORIGIN, req), true);
    assert.equal(isAllowedCorsOrigin("http://127.0.0.1:3000", req), true);
    assert.equal(isAllowedCorsOrigin(FOREIGN_ORIGIN, req), false);
  });

  it("answers OPTIONS preflight for a chrome-extension origin", async () => {
    const response = corsPreflightResponse(
      request("/v1/live/load", {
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
    assert.equal(response.headers.get("Access-Control-Allow-Headers"), "Content-Type, Last-Event-ID");
    assert.equal(await response.text(), "");
  });

  it("keeps website origins working on /v1 responses", () => {
    const headers = corsHeadersForRequest(
      request("/v1/engine", { origin: WEBSITE_ORIGIN }),
    );
    assert.equal(headers.get("Access-Control-Allow-Origin"), WEBSITE_ORIGIN);
    assert.equal(headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS");
    assert.equal(headers.get("Access-Control-Allow-Headers"), "Content-Type, Last-Event-ID");
  });

  it("does not reflect a disallowed origin", () => {
    const preflight = corsPreflightResponse(
      request("/v1/quote", { method: "OPTIONS", origin: FOREIGN_ORIGIN }),
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), null);

    const actual = corsHeadersForRequest(
      request("/v1/engine", { origin: FOREIGN_ORIGIN }),
    );
    assert.equal(actual.get("Access-Control-Allow-Origin"), null);
  });
});
