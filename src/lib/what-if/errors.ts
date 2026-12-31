import type { WhatIfErrorCode } from "./types";

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

export function fail(
  code: WhatIfErrorCode,
  message: string,
  field?: string,
): { ok: false; error: { code: WhatIfErrorCode; message: string; field?: string } } {
  return field
    ? { ok: false, error: { code, message, field } }
    : { ok: false, error: { code, message } };
}

export function failAs(
  code: WhatIfErrorCode,
  message: string,
  field?: string,
): { ok: false; error: { code: WhatIfErrorCode; message: string; field?: string } } {
  return field
    ? { ok: false, error: { code, message, field } }
    : { ok: false, error: { code, message } };
}
