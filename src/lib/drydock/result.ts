import { DRYDOCK_CONTRACT_VERSION } from "./contract";
import type {
  DrydockResult,
  EngineError,
  EngineErrorCode,
  EngineMeta,
} from "./contract";

export const SIMULATED_DISCLAIMER =
  "SIMULATED. Quotes use Meteora DBC math, then DAMM v2 math after migration. Fake money only. Not a forecast.";

export const APPROXIMATE_DYNAMIC_FEE =
  " Dynamic-fee paths are approximate because the volatility accumulator is not advanced.";

export function engineMeta(approximateDynamicFee = false): EngineMeta {
  return {
    contractVersion: DRYDOCK_CONTRACT_VERSION,
    quoteKind: "dbc",
    disclaimer: approximateDynamicFee
      ? `${SIMULATED_DISCLAIMER}${APPROXIMATE_DYNAMIC_FEE}`
      : SIMULATED_DISCLAIMER,
    fakeMoney: true,
    wallet: false,
    transactions: false,
  };
}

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

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
