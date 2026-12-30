import "server-only";

import { configuredAppOrigin } from "@/lib/wallet/origin";
import { ChainError } from "@/lib/chain/errors";

export function appOrigin(): string {
  const configured = configuredAppOrigin();
  if (configured) {
    return configured;
  }
  const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
  if (published) {
    throw new ChainError(503, "APP_URL is not configured.", "app_url_missing");
  }
  return "http://127.0.0.1:3000";
}

export function metadataUri(coinId: string): string {
  return `${appOrigin()}/api/metadata/${coinId}`;
}

export function artworkUrl(preset: string): string {
  return `${appOrigin()}/coins/${preset}.png`;
}
