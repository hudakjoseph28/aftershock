const ALLOW_METHODS = "GET, POST, OPTIONS";
const ALLOW_HEADERS = "Content-Type";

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

export function websiteOrigins(request: Request): Set<string> {
  const origins = new Set<string>();
  const requestUrl = new URL(request.url);
  origins.add(requestUrl.origin);

  const host = request.headers.get("host")?.trim();
  if (host) {
    origins.add(`http://${host}`);
    origins.add(`https://${host}`);
  }

  for (const localHost of ["localhost", "127.0.0.1", "[::1]"]) {
    origins.add(`http://${localHost}:3000`);
    origins.add(`https://${localHost}:3000`);
  }

  for (const envName of ["APP_URL", "NEXT_PUBLIC_DRYDOCK_API_URL"] as const) {
    const configured = process.env[envName]?.trim();
    if (!configured) {
      continue;
    }
    try {
      origins.add(new URL(configured).origin);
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

export function corsHeadersForRequest(request: Request): Headers {
  const headers = new Headers();
  const origin = corsOriginFromHeader(request.headers.get("origin"));
  if (!origin || !isAllowedCorsOrigin(origin, request)) {
    return headers;
  }
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
  headers.set("Access-Control-Allow-Headers", ALLOW_HEADERS);
  headers.set("Vary", "Origin");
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
