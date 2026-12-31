const HELIUS_ENHANCED_BASE = "https://api.helius.xyz/v0";
const HELIUS_RPC_BASE = "https://mainnet.helius-rpc.com";

export function heliusApiKey(): string | null {
  const key = process.env.HELIUS_API_KEY?.trim();
  return key ? key : null;
}

export function heliusConfigured(): boolean {
  return heliusApiKey() !== null;
}

export function redactSecrets(text: string): string {
  const key = heliusApiKey();
  if (!key) {
    return text.replace(/api-key=[^&\s]+/gi, "api-key=redacted");
  }
  return text.split(key).join("redacted").replace(/api-key=[^&\s]+/gi, "api-key=redacted");
}

export function heliusRpcUrl(): string | null {
  const key = heliusApiKey();
  if (!key) return null;
  return `${HELIUS_RPC_BASE}/?api-key=${encodeURIComponent(key)}`;
}

export function heliusAddressTransactionsUrl(
  address: string,
  query: Record<string, string | number | undefined> = {},
): string | null {
  const key = heliusApiKey();
  if (!key) return null;
  const params = new URLSearchParams({ "api-key": key });
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    params.set(name, String(value));
  }
  return `${HELIUS_ENHANCED_BASE}/addresses/${address}/transactions?${params.toString()}`;
}

export interface HeliusNativeTransfer {
  fromUserAccount?: string;
  toUserAccount?: string;
  amount?: number;
}

export interface HeliusEnhancedTx {
  signature?: string;
  timestamp?: number;
  nativeTransfers?: HeliusNativeTransfer[];
}

export async function fetchHeliusAddressTransactions(
  address: string,
  query: Record<string, string | number | undefined> = {},
): Promise<HeliusEnhancedTx[]> {
  const url = heliusAddressTransactionsUrl(address, query);
  if (!url) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Helius history HTTP ${response.status}.`);
    }
    const body = (await response.json()) as unknown;
    return Array.isArray(body) ? (body as HeliusEnhancedTx[]) : [];
  } catch (error) {
    const message = error instanceof Error ? error.message : "Helius history failed.";
    throw new Error(redactSecrets(message));
  } finally {
    clearTimeout(timer);
  }
}
