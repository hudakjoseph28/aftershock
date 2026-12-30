import type { HealthStatus, HistoryItem, TransactionKind } from "@/lib/contract";
import { chainArtworkId } from "@/components/test/artwork";
import type {
  LiveConfig,
  LivePool,
  PreparedView,
  PresetPreview,
  QuoteView,
  TestPresetId,
  WalletBalances,
} from "@/components/test/types";

type WalletSnapshot = {
  wallet: string;
  solLamports: string;
  tokenBalances?: { mint: string; amount: string }[];
};

export type HistoryRow = HistoryItem & {
  title?: string;
  shortSignature?: string;
};

type JsonBody = Record<string, unknown> & { error?: string; message?: string; code?: string };

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!response.ok) {
    throw new Error(body.error || body.message || `Request failed (${response.status})`);
  }
  return body;
}

async function readApi(path: string, init?: RequestInit): Promise<{ response: Response; body: JsonBody }> {
  const response = await fetch(path, { credentials: "include", ...init });
  const body = (await response.json().catch(() => ({}))) as JsonBody;
  return { response, body };
}

function apiError(body: JsonBody, status: number): Error {
  return new Error(body.error || body.message || `Request failed (${status})`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export async function fetchHealth(): Promise<HealthStatus | null> {
  const response = await fetch("/api/health", { credentials: "include" });
  if (!response.ok) return null;
  return (await response.json()) as HealthStatus;
}

export async function fetchPreviews(): Promise<PresetPreview[]> {
  const response = await fetch("/test/preview", { credentials: "include" });
  const body = await readJson<{ presets: PresetPreview[] }>(response);
  return body.presets;
}

function normalizeConfigs(payload: unknown): LiveConfig[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.configs)) {
    return record.configs.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      const id = String(row.id ?? row.presetId ?? "");
      const address = String(row.address ?? row.config ?? "");
      if (!address) return [];
      if (id === "simple" || id === "anti-sniper" || id === "steep" || id === "layered") {
        return [{ id, address, source: "api" as const }];
      }
      return [];
    });
  }
  if (record.configs && typeof record.configs === "object" && !Array.isArray(record.configs)) {
    return normalizeConfigs(record.configs);
  }
  const mapped: LiveConfig[] = [];
  const pairs: [TestPresetId, string[]][] = [
    ["simple", ["simple", "fixed", "DBC_CONFIG_FIXED"]],
    ["anti-sniper", ["anti-sniper", "antiSniper", "antisniper"]],
    ["steep", ["steep"]],
    ["layered", ["layered"]],
  ];
  for (const [id, keys] of pairs) {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "string" && value.length > 30) {
        mapped.push({ id, address: value, source: "api" });
        break;
      }
    }
  }
  return mapped;
}

export async function fetchConfigs(): Promise<LiveConfig[]> {
  const response = await fetch("/api/configs", { credentials: "include" });
  return normalizeConfigs(await response.json().catch(() => ({})));
}

function normalizeProgress(value: unknown): number {
  const progress = Number(value ?? 0);
  if (!Number.isFinite(progress) || progress < 0) return 0;
  return progress > 1 ? progress / 100 : progress;
}

function mapCoinPool(body: JsonBody): LivePool | null {
  const mint = typeof body.mint === "string" ? body.mint : "";
  const pool = typeof body.pool === "string" ? body.pool : "";
  const priceSol = body.priceSol ?? body.price;
  if (!mint || !pool || priceSol == null) return null;
  const fees = body.fees && typeof body.fees === "object" ? (body.fees as Record<string, unknown>) : null;
  const lifecycle = String(body.lifecycle ?? "trading");
  return {
    mint,
    pool,
    config: String(body.config ?? ""),
    creator: String(body.creator ?? ""),
    name: String(body.name ?? ""),
    symbol: String(body.symbol ?? ""),
    priceSol: String(priceSol),
    quoteReserveLamports: String(body.quoteReserveLamports ?? body.quoteReserve ?? "0"),
    thresholdLamports: String(body.thresholdLamports ?? body.migrationQuoteThreshold ?? "0"),
    progress: normalizeProgress(body.progress),
    feeBps: Number(body.feeBps ?? 0),
    feeSecondsLeft: typeof body.feeSecondsLeft === "number" ? body.feeSecondsLeft : null,
    creatorFeesLamports: String(
      body.creatorFeesLamports ?? fees?.creatorUnclaimedQuoteFee ?? fees?.creatorTotalQuoteFee ?? "0",
    ),
    curvePoints: Array.isArray(body.curvePoints) ? (body.curvePoints as LivePool["curvePoints"]) : [],
    curveClosed: Boolean(body.curveClosed) || lifecycle === "completed" || lifecycle === "migrated",
    baseVault: String(body.baseVault ?? ""),
    quoteVault: String(body.quoteVault ?? ""),
    activationPoint: String(body.activationPoint ?? "0"),
    currentPoint: String(body.currentPoint ?? "0"),
    analytical: Boolean(body.analytical),
  };
}

export async function fetchPool(mint: string): Promise<LivePool> {
  const { response, body } = await readApi(`/api/coins/${encodeURIComponent(mint)}`);
  if (!response.ok) throw apiError(body, response.status);
  const mapped = mapCoinPool(body);
  if (!mapped) throw new Error("Coin response was incomplete.");
  return mapped;
}

export async function fetchWallet(wallet: string, mint?: string): Promise<WalletBalances> {
  const snapshot = await readJson<WalletSnapshot>(
    await fetch("/api/wallet", { credentials: "include" }),
  );
  if (snapshot.wallet && snapshot.wallet !== wallet) {
    throw new Error("The session wallet is the only actor for this request.");
  }
  const token = mint ? snapshot.tokenBalances?.find((item) => item.mint === mint) : undefined;
  return {
    wallet: snapshot.wallet || wallet,
    solLamports: snapshot.solLamports,
    tokenBaseUnits: mint ? (token?.amount ?? "0") : null,
    tokenAccountExists: Boolean(token),
  };
}

export async function fetchHistory(): Promise<HistoryRow[]> {
  const { response, body } = await readApi("/api/history");
  if (response.status === 401) return [];
  if (!response.ok) throw apiError(body, response.status);
  const items = Array.isArray(body.items) ? body.items : [];
  return items.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const signature = typeof row.signature === "string" ? row.signature : "";
    const kind = typeof row.kind === "string" ? row.kind : "";
    if (!signature || !kind) return [];
    return [
      {
        id: String(row.id ?? signature),
        wallet: String(row.wallet ?? ""),
        kind: kind as TransactionKind,
        coinId: typeof row.coinId === "string" ? row.coinId : null,
        mint: typeof row.mint === "string" ? row.mint : null,
        signature,
        status: (typeof row.status === "string" ? row.status : "pending") as HistoryItem["status"],
        createdAt: String(row.createdAt ?? ""),
        title: typeof row.title === "string" ? row.title : undefined,
        shortSignature: typeof row.shortSignature === "string" ? row.shortSignature : undefined,
      },
    ];
  });
}

function mapQuote(body: JsonBody, input: { pool?: string; swapBaseForQuote: boolean; amountIn: string }): QuoteView | null {
  const quote = (body.quote && typeof body.quote === "object" ? body.quote : body) as JsonBody;
  if (!quote.amountOut || !quote.minimumAmountOut) return null;
  return {
    pool: String(quote.pool ?? input.pool ?? ""),
    config: String(quote.config ?? ""),
    swapBaseForQuote: Boolean(quote.swapBaseForQuote ?? input.swapBaseForQuote),
    amountIn: String(quote.amountIn ?? input.amountIn),
    amountOut: String(quote.amountOut),
    minimumAmountOut: String(quote.minimumAmountOut),
    feeBps: Number(quote.feeBps ?? 0),
    feeLamports: String(quote.feeLamports ?? quote.grossFee ?? "0"),
    priceImpactBps: typeof quote.priceImpactBps === "number" ? quote.priceImpactBps : null,
    currentPoint: String(quote.currentPoint ?? "0"),
    expiresAt: String(quote.expiresAt ?? new Date().toISOString()),
    preview: Boolean(quote.preview),
  };
}

export async function fetchQuote(input: {
  mint?: string;
  pool?: string;
  presetId?: string;
  swapBaseForQuote: boolean;
  amountIn: string;
}): Promise<QuoteView> {
  if (input.mint) {
    const { response, body } = await readApi("/api/quote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mint: input.mint,
        side: input.swapBaseForQuote ? "sell" : "buy",
        amountIn: input.amountIn,
        slippageBps: 100,
      }),
    });
    if (!response.ok) throw apiError(body, response.status);
    const mapped = mapQuote(body, input);
    if (!mapped) throw new Error("Quote response was incomplete.");
    return { ...mapped, preview: false };
  }
  const fallback = await fetch("/test/quote", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      presetId: input.presetId,
      swapBaseForQuote: input.swapBaseForQuote,
      amountIn: input.amountIn,
    }),
  });
  const body = await readJson<{ quote: QuoteView }>(fallback);
  return { ...body.quote, preview: true };
}

function chainPrepareBody(payload: Record<string, unknown>): Record<string, unknown> {
  const kind = String(payload.kind ?? "");
  if (kind === "launch") {
    return {
      kind,
      wallet: payload.wallet,
      mint: payload.mint,
      name: payload.name,
      symbol: payload.symbol,
      description: payload.description ?? "",
      artworkPreset: chainArtworkId(String(payload.artworkPreset ?? "01")),
      presetId: payload.presetId,
    };
  }
  return {
    kind,
    wallet: payload.wallet,
    mint: payload.mint,
    amountIn: payload.amountIn,
    slippageBps: 100,
  };
}

export async function prepareTransaction(payload: Record<string, unknown>): Promise<PreparedView> {
  const { response, body } = await readApi("/api/tx/prepare", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(chainPrepareBody(payload)),
  });
  if (!response.ok) throw apiError(body, response.status);
  const transactionBase64 = String(body.transactionBase64 ?? "");
  if (!transactionBase64) throw new Error("Prepare response was missing a transaction.");
  return {
    id: String(body.id ?? ""),
    kind: (payload.kind as PreparedView["kind"]) ?? (body.kind as PreparedView["kind"]),
    wallet: String(body.wallet ?? payload.wallet ?? ""),
    transactionBase64,
    blockhash: String(body.blockhash ?? ""),
    lastValidBlockHeight: Number(body.lastValidBlockHeight ?? 0),
    mint: typeof body.mint === "string" ? body.mint : undefined,
    pool: typeof body.pool === "string" ? body.pool : undefined,
    config: typeof body.config === "string" ? body.config : undefined,
    source: "api",
  };
}

async function waitForSignature(signature: string): Promise<{
  signature: string;
  status: "confirmed" | "failed";
  err: unknown;
}> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const { response, body } = await readApi(`/api/tx/${encodeURIComponent(signature)}`);
    if (response.ok) {
      const status = String(body.status ?? "pending");
      if (status === "confirmed" || status === "failed") {
        return { signature, status, err: body.err ?? null };
      }
    }
    await sleep(1000);
  }
  throw new Error("The transaction is still confirming. Check the explorer signature.");
}

export async function submitTransaction(input: {
  preparedId: string;
  signedTransactionBase64: string;
}): Promise<{ signature: string; status: "confirmed" | "failed"; err: unknown }> {
  if (!input.preparedId) {
    throw new Error("A prepared transaction id is required.");
  }
  const { response, body } = await readApi("/api/tx/submit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      preparedId: input.preparedId,
      signedTransactionBase64: input.signedTransactionBase64,
    }),
  });
  if (!response.ok) throw apiError(body, response.status);
  const signature = String(body.signature ?? "");
  if (!signature) throw new Error("Submit response was missing a signature.");
  if (body.status === "confirmed" || body.status === "failed") {
    return {
      signature,
      status: body.status,
      err: body.err ?? null,
    };
  }
  return waitForSignature(signature);
}

export async function fetchFaucetStatus(): Promise<{ available: boolean; message?: string } | null> {
  const response = await fetch("/api/faucet", { credentials: "include" });
  if (response.status === 404 || response.status === 405) return null;
  const body = (await response.json().catch(() => ({}))) as {
    available?: boolean;
    message?: string;
  };
  return {
    available: Boolean(body.available),
    message: body.message,
  };
}

export async function requestFaucet(wallet: string): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch("/api/faucet", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ wallet }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    status?: string;
  };
  if (!response.ok) return { ok: false, error: body.message || body.error || "Faucet request failed" };
  return { ok: true };
}
