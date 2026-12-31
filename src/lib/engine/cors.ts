import { aftershockConfig } from "./config";

const ALLOW_METHODS = "GET, POST, OPTIONS";
const ALLOW_HEADERS = "Content-Type, Last-Event-ID";

export const CORS_ALLOW_METHODS = ALLOW_METHODS;
export const CORS_ALLOW_HEADERS = ALLOW_HEADERS;

export function corsOriginFromHeader(value: string | null): string | null {
  if (!value || value === "null") {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) {
    return null;
  }
  if (url.protocol === "chrome-extension:") {
    if (!url.hostname || (url.pathname && url.pathname !== "/")) {
      return null;
    }
    return `chrome-extension://${url.hostname}`;
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    return url.origin;
  }
  return null;
}

export function isChromeExtensionOrigin(origin: string): boolean {
  return origin.startsWith("chrome-extension://") && origin.length > "chrome-extension://".length;
}

function addLocalOrigins(origins: Set<string>, port: number): void {
  for (const localHost of ["localhost", "127.0.0.1", "[::1]"]) {
    origins.add(`http://${localHost}:${port}`);
    origins.add(`https://${localHost}:${port}`);
  }
}

export function websiteOrigins(request: Request): Set<string> {
  const origins = new Set<string>();
  const requestUrl = new URL(request.url);
  origins.add(requestUrl.origin);

  const host = request.headers.get("host")?.trim();
  if (host) {
    origins.add(`http://${host}`);
    origins.add(`https://${host}`);
  }

  const { port, corsAllowedOrigins, appUrl } = aftershockConfig();
  addLocalOrigins(origins, 3000);
  if (port !== 3000) {
    addLocalOrigins(origins, port);
  }

  for (const origin of corsAllowedOrigins) {
    origins.add(origin);
  }
  if (appUrl) {
    origins.add(appUrl);
  }

  const publicApi = process.env.NEXT_PUBLIC_DRYDOCK_API_URL?.trim();
  if (publicApi) {
    try {
      origins.add(new URL(publicApi).origin);
    } catch {
      // Ignore a malformed configured origin; request matching still applies.
    }
  }

  return origins;
}

export function isAllowedCorsOrigin(origin: string, request: Request): boolean {
  if (isChromeExtensionOrigin(origin)) {
    return true;
  }
  return websiteOrigins(request).has(origin);
}

export function corsHeadersForRequest(
  request: Request,
  options: { exposeRetryAfter?: boolean } = {},
): Headers {
  const headers = new Headers();
  const origin = corsOriginFromHeader(request.headers.get("origin"));
  if (!origin || !isAllowedCorsOrigin(origin, request)) {
    return headers;
  }
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
  headers.set("Access-Control-Allow-Headers", ALLOW_HEADERS);
  headers.set("Vary", "Origin");
  if (options.exposeRetryAfter) {
    headers.set("Access-Control-Expose-Headers", "Retry-After");
  }
  return headers;
}

export function applyCorsHeaders(target: Headers, request: Request): void {
  corsHeadersForRequest(request).forEach((value, key) => {
    target.set(key, value);
  });
}

export function corsPreflightResponse(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeadersForRequest(request),
  });
}
