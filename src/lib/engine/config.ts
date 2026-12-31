/**
 * Aftershock runtime config. Values come from process environment only.
 * The backend does not read a committed secrets file, and clients never send
 * these names.
 */

export const DEFAULT_PORT = 3000;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_RATE_LIMIT_MAX = 120;

function envTrim(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function envPositiveInt(name: string, fallback: number): number {
  const raw = envTrim(name);
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseOriginList(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  const origins: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    try {
      origins.push(new URL(trimmed).origin);
    } catch {
      // Ignore a malformed configured origin.
    }
  }
  return origins;
}

export interface AftershockConfig {
  heliusApiKey: string | null;
  corsAllowedOrigins: string[];
  appUrl: string | null;
  solanaRpcUrl: string | null;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  port: number;
}

export function aftershockConfig(): AftershockConfig {
  const appUrlRaw = envTrim("APP_URL");
  let appUrl: string | null = null;
  if (appUrlRaw) {
    try {
      appUrl = new URL(appUrlRaw).origin;
    } catch {
      appUrl = null;
    }
  }

  return {
    heliusApiKey: envTrim("HELIUS_API_KEY") ?? null,
    corsAllowedOrigins: parseOriginList(envTrim("CORS_ALLOWED_ORIGINS")),
    appUrl,
    solanaRpcUrl: envTrim("SOLANA_RPC_URL") ?? null,
    rateLimitWindowMs: envPositiveInt(
      "RATE_LIMIT_WINDOW_MS",
      DEFAULT_RATE_LIMIT_WINDOW_MS,
    ),
    rateLimitMax: envPositiveInt("RATE_LIMIT_MAX", DEFAULT_RATE_LIMIT_MAX),
    port: envPositiveInt("PORT", DEFAULT_PORT),
  };
}

export function heliusConfigured(): boolean {
  return aftershockConfig().heliusApiKey !== null;
}
