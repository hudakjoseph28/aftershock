#!/usr/bin/env node
// Aftershock stress harness: runs every shard as a parallel worker process,
// then merges the JSON results into one pass/fail table.
//
//   node scripts/stress/run.mjs [--base http://127.0.0.1:5321] [--repo .] [--out results-dir] [--workers 8] [--only shard,shard]
//
// Each shard sends its own x-forwarded-for client key so parallel shards do not
// share one rate-limit bucket. HTTP 429s are retried with backoff and counted
// separately from real failures.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const base = opt("--base", process.env.STRESS_BASE || "http://127.0.0.1:5321");
const repo = path.resolve(opt("--repo", process.env.STRESS_REPO || process.cwd()));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = path.resolve(opt("--out", path.join(here, "results", stamp)));
const all = ["resolve-load", "what-if", "safe-size", "confidence-analytics", "sse-alerts", "edge-cases", "infra", "extension-static"];
const only = opt("--only", "");
const shards = only ? only.split(",").map((s) => s.trim()).filter(Boolean) : all;
const workers = Math.min(Number(opt("--workers", String(shards.length))), shards.length);

fs.mkdirSync(outDir, { recursive: true });

async function waitForServer() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(base + "/v1/health", { signal: AbortSignal.timeout(5000) });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

if (!(await waitForServer())) {
  console.error(`server at ${base} did not answer /v1/health`);
  process.exit(2);
}

const started = Date.now();
const queue = [...shards];
const timings = {};
const reruns = {};
async function worker(id) {
  while (queue.length) {
    const shard = queue.shift();
    const t0 = Date.now();
    await new Promise((resolve) => {
      const log = fs.createWriteStream(path.join(outDir, `${shard}.log`));
      const child = spawn(process.execPath, [path.join(here, "shard.mjs"), shard, outDir], {
        cwd: repo,
        env: { ...process.env, STRESS_BASE: base, STRESS_REPO: repo },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.pipe(log);
      child.stderr.pipe(log);
      child.stdout.on("data", (d) => process.stdout.write(d));
      child.on("exit", (code, signal) => {
        if (code !== 0) console.error(`shard ${shard} exited with code ${code} signal ${signal}`);
        resolve({ code, signal });
      });
    });
    if (!fs.existsSync(path.join(outDir, shard + ".json")) && (reruns[shard] ?? 0) < 1) {
      console.error("shard " + shard + " wrote no results; rerunning it once");
      reruns[shard] = (reruns[shard] ?? 0) + 1;
      queue.push(shard);
    }
    timings[shard] = { worker: id, ms: Date.now() - t0 };
  }
}
console.log(`Running ${shards.length} shards on ${workers} parallel workers against ${base}`);
await Promise.all(Array.from({ length: workers }, (_, i) => worker(i + 1)));
const wallMs = Date.now() - started;

const merged = { base, repo, startedAt: new Date(started).toISOString(), wallMs, workers, shards: {}, results: [] };
for (const shard of shards) {
  const f = path.join(outDir, `${shard}.json`);
  if (!fs.existsSync(f)) {
    merged.shards[shard] = { error: "no result file", ...timings[shard] };
    continue;
  }
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  const pass = j.results.filter((r) => r.status === "pass").length;
  const limited = j.results.filter((r) => r.status === "rate-limited").length;
  merged.shards[shard] = { checks: j.results.length, passed: pass, failed: j.results.length - pass - limited, rateLimited: limited, durationMs: j.durationMs, stats: j.stats, ...timings[shard] };
  merged.results.push(...j.results);
}
const total = merged.results.length;
const passed = merged.results.filter((r) => r.status === "pass").length;
const limited = merged.results.filter((r) => r.status === "rate-limited").length;
const sum = (k) => Object.values(merged.shards).reduce((n, s) => n + (s.stats?.[k] ?? 0), 0);
merged.summary = { total, passed, failed: total - passed - limited, rateLimited: limited, requests: sum("requests"), rateLimited429: sum("rateLimited429"), retried429: sum("retried429"), upstream429: sum("upstream429") };
fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(merged, null, 2));

const lines = [];
lines.push(`# Stress test results`, "");
lines.push(`Target: ${base}. Started ${merged.startedAt}. Wall time ${(wallMs / 1000).toFixed(1)}s with ${workers} parallel workers.`, "");
lines.push(`**${passed} of ${total} checks passed.** Failed: ${total - passed - limited}. Still rate-limited by upstream RPC after retries: ${limited}.`, "");
lines.push(`HTTP requests sent: ${merged.summary.requests}. App-level HTTP 429 responses: ${merged.summary.rateLimited429} (retried with backoff: ${merged.summary.retried429}). Upstream RPC rate-limit errors hit during checks: ${merged.summary.upstream429}.`, "");
lines.push("| Shard | Checks | Passed | Failed | Rate-limited | Shard time |", "| --- | ---: | ---: | ---: | ---: | ---: |");
for (const [s, v] of Object.entries(merged.shards)) lines.push(`| ${s} | ${v.checks ?? 0} | ${v.passed ?? 0} | ${v.failed ?? 0} | ${v.rateLimited ?? 0} | ${((v.durationMs ?? 0) / 1000).toFixed(1)}s |`);
lines.push("", "| Result | Shard | Check | Time | Note |", "| --- | --- | --- | ---: | --- |");
for (const r of merged.results) lines.push(`| ${r.status === "pass" ? "PASS" : r.status === "rate-limited" ? "RATE-LIMITED" : "FAIL"} | ${r.shard} | ${r.name.replace(/\|/g, "/")} | ${r.ms}ms | ${String(r.note ?? "").replace(/\|/g, "/").replace(/\n/g, " ")} |`);
fs.writeFileSync(path.join(outDir, "summary.md"), lines.join("\n") + "\n");

console.log("\n" + lines.slice(0, 7 + shards.length).join("\n"));
console.log(`\nResults: ${path.join(outDir, "summary.md")}`);
process.exit(passed === total && total > 0 ? 0 : 1);
