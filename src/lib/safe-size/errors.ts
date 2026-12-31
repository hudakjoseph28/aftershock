import type { SafeSizeErrorCode } from "./types";

export function fail(
  code: SafeSizeErrorCode,
  message: string,
  field?: string,
): { ok: false; error: { code: SafeSizeErrorCode; message: string; field?: string } } {
  return field
    ? { ok: false, error: { code, message, field } }
    : { ok: false, error: { code, message } };
}
