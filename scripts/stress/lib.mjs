// Shared helpers for the Aftershock stress harness.
import fs from "node:fs";
import path from "node:path";

export const BASE = (process.env.STRESS_BASE || "http://127.0.0.1:5321").replace(/\/$/, "");
export const REPO = process.env.STRESS_REPO || process.cwd();

export const COINS = {
  max: { name: "Max (PumpSwap, Token-2022)", address: "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh", mint: "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh", kind: "pumpswap", token2022: true },
  gme: { name: "GME (Meteora DBC)", address: "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS", mint: "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS", kind: "dbc" },
  san: { name: "SAN (Meteora DAMM v2)", address: "J5HCtfNxMMqijXYsRqWnxp9VDR1gKzG1p3qEBZm3BAGS", mint: "J5HCtfNxMMqijXYsRqWnxp9VDR1gKzG1p3qEBZm3BAGS", kind: "damm-v2" },
  pumpCurve: { name: "pump.fun curve (pre-bond, Token-2022)", address: "8HzL8naU9BFzFxmHfZ9o3oQH8d82pT9hKpHuNqYKpump", mint: "8HzL8naU9BFzFxmHfZ9o3oQH8d82pT9hKpHuNqYKpump", kind: "pumpfun-curve", token2022: true },
  pumpCurve2: { name: "pump.fun curve #2", address: "CnvvfudV1mWfbzKTyWWZw8ErWEXGzb2KCb2Q94ERpump", mint: "CnvvfudV1mWfbzKTyWWZw8ErWEXGzb2KCb2Q94ERpump", kind: "pumpfun-curve" },
  fartPair: { name: "Fartcoin Raydium pair", address: "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw", mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", kind: "pair" },
  fartMint: { name: "Fartcoin mint", address: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", kind: "mint" },
  fartPairLower: { name: "Fartcoin pair lowercased", address: "bzc9nzfmqkxr6fz1dbph7bdf9broyef6pnzesp7v5iiw", mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", kind: "pair" },
  dupe: { name: "DUPE (Meteora DAMM v1)", address: "fRfKGCriduzDwSudCwpL7ySCEiboNuryhZDVJtr1a1C", mint: "fRfKGCriduzDwSudCwpL7ySCEiboNuryhZDVJtr1a1C", kind: "damm-v1" },
  launchlab: { name: "Raydium LaunchLab (Token-2022)", address: "AutUfmKdqYA4vsYZt7XQsz4NN9mLCM6mScYyDBkRNK1i", mint: "AutUfmKdqYA4vsYZt7XQsz4NN9mLCM6mScYyDBkRNK1i", kind: "launchlab", token2022: true },
  bonk: { name: "BONK", address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", kind: "mint" },
  pyusd: { name: "PYUSD (Token-2022)", address: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", mint: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", kind: "token-2022", token2022: true },
  dustPair: { name: "Dust PumpSwap pair (~0 reserve)", address: "8SLZiSe8kazWEESnP7G3J54myjB1YsUpTrnri2w2ADZY", mint: "G81X2SveW3LS2kT8xeVEkWGYvJ6zstwNydns684Kpump", kind: "dust" },
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CheckFail extends Error {}
export function assert(cond, msg) {
  if (!cond) throw new CheckFail(msg);
}

const stats = { requests: 0, rateLimited429: 0, retried429: 0, upstream429: 0 };

function looksUpstream429(status, text) {
  if (status === 429) return false;
  return /\b429\b|too many requests|rate.?limit/i.test(text || "") && status >= 500;
}

/**
 * HTTP call with 429 backoff. App-level 429 (our rate limiter) is retried and
 * counted separately; it is never counted as a functional failure unless it
 * persists past all retries.
 */
export async function call(pathname, opts = {}) {
  const {
    method = "GET",
    body,
    headers = {},
    timeoutMs = 60000,
    ip,
    retries = 4,
    raw = false,
    expect429 = false,
  } = opts;
  const h = { ...headers };
  if (body !== undefined && !h["content-type"]) h["content-type"] = "application/json";
  if (ip) h["x-forwarded-for"] = ip;
  let attempt = 0;
  for (;;) {
    const t0 = Date.now();
    stats.requests += 1;
    let res;
    try {
      res = await fetch(BASE + pathname, {
        method,
        headers: h,
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "manual",
      });
    } catch (e) {
      return { status: 0, ms: Date.now() - t0, error: String(e?.name === "TimeoutError" ? "timeout" : e), json: null, text: "", headers: new Headers() };
    }
    const text = await res.text().catch(() => "");
    const ms = Date.now() - t0;
    let json = null;
    if (!raw) {
      try { json = JSON.parse(text); } catch { json = null; }
    }
    if (res.status === 429 && !expect429) {
      stats.rateLimited429 += 1;
      if (attempt < retries) {
        attempt += 1;
        stats.retried429 += 1;
        const ra = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 + 250 : 1500 * 2 ** attempt);
        continue;
      }
    }
    if (looksUpstream429(res.status, text)) stats.upstream429 += 1;
    return { status: res.status, ms, json, text, headers: res.headers, retries: attempt };
  }
}

/** Open an SSE stream and collect events until predicate or timeout. */
export async function sse(pathname, opts = {}) {
  const { headers = {}, ip, timeoutMs = 20000, until } = opts;
  const h = { accept: "text/event-stream", ...headers };
  if (ip) h["x-forwarded-for"] = ip;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  stats.requests += 1;
  try {
    const res = await fetch(BASE + pathname, { headers: h, signal: ctrl.signal });
    const ctype = res.headers.get("content-type") || "";
    if (!ctype.includes("text/event-stream")) {
      const text = await res.text().catch(() => "");
      let json = null;
      try { json = JSON.parse(text); } catch {}
      if (res.status === 429) stats.rateLimited429 += 1;
      return { status: res.status, ctype, events: [], json, text, ms: Date.now() - t0, headers: res.headers };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const events = [];
    let firstEventMs = null;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const ev = { event: "message", data: "", id: null };
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) ev.event = line.slice(6).trim();
            else if (line.startsWith("data:")) ev.data += line.slice(5).trim();
            else if (line.startsWith("id:")) ev.id = line.slice(3).trim();
          }
          if (ev.data || ev.event !== "message") {
            events.push(ev);
            if (firstEventMs === null) firstEventMs = Date.now() - t0;
          }
        }
        if (until ? until(events) : events.length > 0) break;
      }
    } catch {
      // aborted by timeout: return what we have
    }
    ctrl.abort();
    return { status: res.status, ctype, events, firstEventMs, ms: Date.now() - t0, headers: res.headers };
  } catch (e) {
    return { status: 0, ctype: "", events: [], error: String(e?.name === "AbortError" ? "timeout" : e), ms: Date.now() - t0, headers: new Headers() };
  } finally {
    clearTimeout(timer);
  }
}

export function okEnvelope(r, label = "response") {
  assert(r.status !== 0, `${label}: request failed (${r.error})`);
  assert(r.status !== 429, `${label}: still rate-limited (429) after retries`);
  assert(r.json && typeof r.json === "object", `${label}: non-JSON response, HTTP ${r.status}: ${(r.text || "").slice(0, 120)}`);
  assert(r.json.ok === true, `${label}: HTTP ${r.status} ${r.json?.error?.code ?? ""} ${r.json?.error?.message ?? ""}`.trim());
  return r.json.value;
}

export function errEnvelope(r, label = "response", codes) {
  assert(r.status !== 0, `${label}: request failed (${r.error})`);
  assert(r.status >= 400 && r.status < 500, `${label}: expected 4xx, got HTTP ${r.status} ${(r.text || "").slice(0, 120)}`);
  assert(r.json && r.json.ok === false && r.json.error?.code, `${label}: expected error envelope, got ${(r.text || "").slice(0, 160)}`);
  if (codes) assert(codes.includes(r.json.error.code), `${label}: unexpected error code ${r.json.error.code}`);
  return r.json.error;
}

export function noServerError(r, label = "response") {
  assert(r.status !== 0, `${label}: request failed (${r.error})`);
  assert(r.status < 500, `${label}: HTTP ${r.status} ${(r.text || "").slice(0, 160)}`);
  assert(r.json && typeof r.json.ok === "boolean", `${label}: expected JSON envelope, HTTP ${r.status}`);
}

const holderCache = new Map();
/** Top sellable holder wallets for a coin, via enrich (retried once if holders time out). */
export async function topHolders(address, ip, n = 5) {
  if (holderCache.has(address)) return holderCache.get(address).slice(0, n);
  let holders = [];
  for (let i = 0; i < 3 && holders.length === 0; i++) {
    const r = await call("/v1/live/enrich", { method: "POST", body: { address }, ip, timeoutMs: 90000 });
    holders = (r.json?.value?.snapshot?.holders ?? []).filter((h) => !h.excludedFromSellImpact).map((h) => h.wallet ?? h.owner).filter(Boolean);
    if (!holders.length) await sleep(2000);
  }
  holderCache.set(address, holders);
  return holders.slice(0, n);
}

export function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

/** Public RPC / upstream provider throttling surfaced by the API as an error message. */
export function isUpstreamLimit(msg) {
  return /\b429\b|too many requests|rate limits? exceeded|connection rate limit/i.test(msg || "");
}

export async function runShard(name, checks, outDir) {
  const results = [];
  const started = Date.now();
  const conc = Number(process.env.STRESS_SHARD_CONCURRENCY || 1);
  let next = 0;
  async function worker() {
    while (next < checks.length) {
      const c = checks[next++];
      const t0 = Date.now();
      const row = { shard: name, id: c.id, name: c.name, category: c.category ?? name };
      let attempts = 0;
      for (;;) {
        attempts += 1;
        try {
          const note = await c.run();
          row.status = "pass";
          if (note !== undefined) row.note = typeof note === "string" ? note : JSON.stringify(note);
          else delete row.note;
          break;
        } catch (e) {
          const msg = String(e?.message ?? e);
          row.note = msg.slice(0, 400);
          if (isUpstreamLimit(msg) && attempts <= 3) {
            stats.upstream429 += 1;
            await sleep(3000 * attempts);
            continue;
          }
          row.status = isUpstreamLimit(msg) ? "rate-limited" : "fail";
          break;
        }
      }
      if (attempts > 1) row.attempts = attempts;
      row.ms = Date.now() - t0;
      results.push(row);
      console.log(`[${name}] ${row.status.toUpperCase()} ${c.id} ${c.name} (${row.ms}ms)${row.status === "fail" ? " :: " + row.note : ""}`);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, conc) }, worker));
  const order = new Map(checks.map((c, i) => [c.id, i]));
  results.sort((a, b) => order.get(a.id) - order.get(b.id));
  const out = { shard: name, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, stats, results };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(out, null, 2));
  const passed = results.filter((r) => r.status === "pass").length;
  console.log(`[${name}] done ${passed}/${results.length} in ${out.durationMs}ms; 429s=${stats.rateLimited429}`);
}
