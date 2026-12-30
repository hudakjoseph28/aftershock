import "server-only";

import { AuthRequestError } from "@/lib/wallet/origin";

export function assertBrowserWrite(request: Request): void {
  const site = request.headers.get("sec-fetch-site");
  if (site === "same-origin" || site === "none") {
    return;
  }
  if (site) {
    throw new AuthRequestError(403, "forbidden");
  }
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") {
    throw new AuthRequestError(403, "forbidden");
  }
}
