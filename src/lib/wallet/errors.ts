export class WalletClientError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WalletClientError";
    this.code = code;
  }
}

export function isUserCancel(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = "code" in error ? error.code : undefined;
  const message = "message" in error ? String(error.message) : "";
  return (
    code === 4001 ||
    code === "4001" ||
    /reject|cancel|denied|declined/i.test(message)
  );
}

export function cancelMessage(): string {
  return "You canceled in Phantom. Nothing was sent.";
}
