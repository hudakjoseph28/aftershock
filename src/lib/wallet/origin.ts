import "server-only";

export class AuthRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AuthRequestError";
    this.status = status;
  }
}

export function normalizeOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AuthRequestError(400, "invalid origin");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AuthRequestError(400, "invalid origin");
  }
  return url.origin;
}

export function configuredAppOrigin(): string | null {
  const configured = process.env.APP_URL?.trim() ?? "";
  if (configured === "") {
    return null;
  }
  return normalizeOrigin(configured);
}

export function resolveChallengeOrigin(request: Request): string {
  const configured = configuredAppOrigin();
  const header = request.headers.get("origin");
  const requestOrigin =
    header && header !== "null" ? safeOrigin(header) : null;

  if (configured) {
    if (requestOrigin && requestOrigin !== configured) {
      throw new AuthRequestError(403, "origin mismatch");
    }
    return configured;
  }
  if (requestOrigin) {
    return requestOrigin;
  }
  throw new AuthRequestError(403, "missing origin");
}

export function originHost(origin: string): string {
  return new URL(origin).host;
}

function safeOrigin(value: string): string | null {
  try {
    return normalizeOrigin(value);
  } catch {
    return null;
  }
}
