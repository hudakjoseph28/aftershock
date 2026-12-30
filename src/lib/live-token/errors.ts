import type { DrydockResult, EngineError, EngineErrorCode } from "./contract";

export function ok<T>(value: T): DrydockResult<T> {
  return { ok: true, value };
}

export function fail<T>(
  code: EngineErrorCode,
  message: string,
  field?: string,
): DrydockResult<T> {
  const error: EngineError = field ? { code, message, field } : { code, message };
  return { ok: false, error };
}

export function isRateLimitError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return (
    text.includes("429") ||
    text.toLowerCase().includes("too many requests") ||
    text.toLowerCase().includes("rate limit")
  );
}
