export class ChainError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code = "chain_error") {
    super(message);
    this.name = "ChainError";
    this.status = status;
    this.code = code;
  }
}

export function isChainError(error: unknown): error is ChainError {
  return error instanceof ChainError;
}
