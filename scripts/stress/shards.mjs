// Shard definitions: each shard is an independent list of checks.
import fs from "node:fs";
import path from "node:path";
import { COINS, REPO, assert, call, sse, okEnvelope, errEnvelope, noServerError, topHolders, sleep } from "./lib.mjs";

const C = COINS;
const ipFor = (shard, n) => `10.${shard}.${n}.1`;

function finite(x) { return typeof x === "number" && Number.isFinite(x); }

// ---------------------------------------------------------------- resolve/load
function resolveLoad() {
  const checks = [];
  const ip = ipFor(1, 1);
  const list = [C.max, C.gme, C.san, C.pumpCurve, C.fartPair, C.fartMint, C.fartPairLower, C.dupe, C.launchlab, C.bonk, C.pyusd, C.dustPair, C.pumpCurve2];
  for (const coin of list) {
    checks.push({
      id: `RL-resolve-${coin.address.slice(0, 6)}`,
      name: `resolve ${coin.name}`,
      run: async () => {
        const v = okEnvelope(await call("/v1/resolve", { method: "POST", body: { address: coin.address }, ip, timeoutMs: 60000 }), "resolve");
        assert(v.mint === coin.mint, `mint ${v.mint} != expected ${coin.mint}`);
        return `kind=${v.inputKind} dex=${v.primaryPool?.dex ?? "none"} method=${v.quoteMethod ?? "?"}`;
      },
    });
  }
  for (const coin of [C.max, C.gme, C.san, C.pumpCurve, C.fartPair, C.dupe, C.launchlab, C.dustPair, C.pyusd, C.bonk]) {
    checks.push({
      id: `RL-load-${coin.address.slice(0, 6)}`,
      name: `live load ${coin.name}`,
      run: async () => {
        const r = await call("/v1/live/load", { method: "POST", body: { address: coin.address, candleLimit: 100 }, ip, timeoutMs: 90000 });
        const v = okEnvelope(r, "load");
        const s = v.snapshot;
        assert(s && s.mint === coin.mint, `snapshot mint ${s?.mint} != ${coin.mint}`);
        assert(Array.isArray(s.candles), "snapshot.candles missing");
        return `${s.symbol ?? ""} candles=${s.candles.length} method=${s.quoteMethod} mcapUsd=${s.marketCapUsd ?? "null"} ${r.ms}ms`;
      },
    });
  }
  checks.push({
    id: "RL-resolve-get",
    name: "resolve via GET query",
    run: async () => {
      const v = okEnvelope(await call(`/v1/resolve?address=${C.max.address}`, { ip }), "resolve GET");
      assert(v.mint === C.max.mint, "GET resolve mint mismatch");
    },
  });
  checks.push({
    id: "RL-live-get",
    name: "GET /v1/live/:address snapshot",
    run: async () => {
      const r = await call(`/v1/live/${C.san.address}`, { ip, timeoutMs: 90000 });
      assert(r.status === 200 && r.json?.ok === true, `HTTP ${r.status} ${r.json?.error?.message ?? ""}`);
      return `${r.ms}ms`;
    },
  });
  checks.push({
    id: "RL-pair-pins-pool",
    name: "pasted pair resolves to its mint and pins the pair",
    run: async () => {
      const v = okEnvelope(await call("/v1/resolve", { method: "POST", body: { address: C.fartPair.address }, ip }), "resolve pair");
      assert(v.inputKind === "pair", `inputKind ${v.inputKind}`);
      assert(v.primaryPool?.poolAddress === C.fartPair.address, `primary pool ${v.primaryPool?.poolAddress}`);
    },
  });
  checks.push({
    id: "RL-lowercase",
    name: "lowercased pair resolves to canonical mint",
    run: async () => {
      const v = okEnvelope(await call("/v1/resolve", { method: "POST", body: { address: C.fartPairLower.address }, ip }), "resolve lowercase");
      assert(v.mint === C.fartMint.mint, `mint ${v.mint}`);
    },
  });
  checks.push({
    id: "RL-load-intervals",
    name: "load with 60s candle interval",
    run: async () => {
      const v = okEnvelope(await call("/v1/live/load", { method: "POST", body: { address: C.max.address, candleIntervalSeconds: 60, candleLimit: 50 }, ip, timeoutMs: 90000 }), "load 60s");
      assert(Array.isArray(v.snapshot?.candles), "no candles array");
      return `interval=${v.snapshot.candleIntervalSeconds} candles=${v.snapshot.candles.length}`;
    },
  });
  return checks;
}

// ---------------------------------------------------------------- what-if
function whatIf() {
  const checks = [];
  const ip = ipFor(2, 1);
  const coins = [C.max, C.gme, C.san, C.pumpCurve, C.fartPair];
  const modes = [
    ["top5-instant", { preset: "top-5-holders", shareSoldBps: 10000 }],
    ["top10-instant", { preset: "top-10-holders", shareSoldBps: 10000 }],
    ["supply-5pct", { preset: "supply-share", shareSoldBps: 500 }],
    ["top5-twap", { preset: "top-5-holders", shareSoldBps: 10000, mode: "twap" }],
    ["top5-partial", { preset: "top-5-holders", shareSoldBps: 10000, mode: "partial", partialShareBps: 5000 }],
  ];
  const checkValue = (v, label) => {
    assert(finite(v.percentMoveBps), `${label}: percentMoveBps missing`);
    assert(v.percentMoveBps <= 0, `${label}: sell moved price up (${v.percentMoveBps} bps)`);
    assert(Array.isArray(v.candles), `${label}: candles missing`);
    for (const c of v.candles) assert(c.source === "projected", `${label}: candle source ${c.source}`);
  };
  for (const coin of coins) {
    for (const [label, body] of modes) {
      checks.push({
        id: `WI-${coin.address.slice(0, 6)}-${label}`,
        name: `what-if ${label} on ${coin.name}`,
        run: async () => {
          const r = await call("/v1/what-if", { method: "POST", body: { address: coin.address, ...body }, ip, timeoutMs: 90000 });
          const v = okEnvelope(r, label);
          checkValue(v, label);
          if (body.mode) assert(v.mode === body.mode, `mode echoed as ${v.mode}`);
          if (body.mode === "twap") assert(Array.isArray(v.chunks) && v.chunks.length > 0, "twap chunks missing");
          if (Array.isArray(v.sellers) && Array.isArray(v.excluded)) {
            const ex = new Set(v.excluded.map((e) => e.owner ?? e.wallet));
            for (const s of v.sellers) assert(!ex.has(s.wallet) || s.wallet === "supply", `excluded wallet ${s.wallet} counted as seller`);
          }
          return `move=${v.percentMoveBps}bps sellers=${v.sellers?.length} excluded=${v.excluded?.length ?? "n/a"} candles=${v.candles.length} method=${v.quoteMethod} ${r.ms}ms`;
        },
      });
    }
    checks.push({
      id: `WI-${coin.address.slice(0, 6)}-wallet`,
      name: `what-if single top holder on ${coin.name}`,
      run: async () => {
        const hs = await topHolders(coin.address, ip, 3);
        assert(hs.length > 0, "no sellable holders returned by enrich, cannot pick a wallet");
        let last = null;
        for (const w of hs) {
          const r = await call("/v1/what-if", { method: "POST", body: { address: coin.address, wallets: [w], shareSoldBps: 10000 }, ip, timeoutMs: 90000 });
          if (r.json?.ok) {
            checkValue(r.json.value, "wallet");
            return `wallet=${w.slice(0, 6)} move=${r.json.value.percentMoveBps}bps`;
          }
          last = `${w}: HTTP ${r.status} ${r.json?.error?.code} ${r.json?.error?.message}`;
        }
        throw new Error(`single-wallet what-if failed for enrich top holders; last: ${last}`);
      },
    });
  }
  checks.push({
    id: "WI-candle-paths",
    name: "what-if returns instant/twap/partial candle paths",
    run: async () => {
      const v = okEnvelope(await call("/v1/what-if", { method: "POST", body: { address: C.max.address, preset: "top-5-holders", shareSoldBps: 10000, mode: "twap" }, ip, timeoutMs: 90000 }), "paths");
      const p = v.candlePaths;
      assert(p && Array.isArray(p.instant) && Array.isArray(p.twap) && Array.isArray(p.partial), "candlePaths missing");
      return `instant=${p.instant.length} twap=${p.twap.length} partial=${p.partial.length}`;
    },
  });
  checks.push({
    id: "WI-twap-organic",
    name: "TWAP with organic buy absorption",
    run: async () => {
      const v = okEnvelope(await call("/v1/what-if", { method: "POST", body: { address: C.fartMint.address, preset: "top-5-holders", shareSoldBps: 10000, mode: "twap", absorbOrganicBuys: true, durationMinutes: 15, chunkCount: 6 }, ip, timeoutMs: 90000 }), "twap organic");
      assert(v.mode === "twap", "mode not twap");
      return `chunks=${v.chunks?.length} organic=${v.organicBuyAbsorption?.status}`;
    },
  });
  checks.push({
    id: "WI-dust-pair",
    name: "what-if supply 5% on dust pair degrades cleanly",
    run: async () => {
      const r = await call("/v1/what-if", { method: "POST", body: { address: C.dustPair.address, preset: "supply-share", shareSoldBps: 500 }, ip, timeoutMs: 90000 });
      noServerError(r, "dust what-if");
      return r.json.ok ? `ok move=${r.json.value.percentMoveBps}bps` : `clean error ${r.json.error.code}: ${r.json.error.message}`;
    },
  });
  return checks;
}

// ---------------------------------------------------------------- safe size
function safeSize() {
  const checks = [];
  const ip = ipFor(3, 1);
  const checkSS = (v) => {
    assert(typeof v.maxBuySol === "string" && Number(v.maxBuySol) >= 0, `maxBuySol ${v.maxBuySol}`);
    assert(["now", "after-top-5-twap"].includes(v.limitingScenario), `limitingScenario ${v.limitingScenario}`);
    assert(Array.isArray(v.curve), "curve missing");
    assert(v.now && finite(v.now.exitSlippageBps), "now.exitSlippageBps missing");
  };
  for (const coin of [C.max, C.gme, C.san, C.pumpCurve, C.fartPair, C.fartMint, C.dupe, C.launchlab, C.bonk]) {
    checks.push({
      id: `SS-${coin.address.slice(0, 6)}`,
      name: `safe size ${coin.name}`,
      run: async () => {
        const r = await call("/v1/safe-size", { method: "POST", body: { address: coin.address }, ip, timeoutMs: 120000 });
        const v = okEnvelope(r, "safe-size");
        checkSS(v);
        return `maxBuySol=${v.maxBuySol} cap=${v.maxExitSlippageBps}bps limiting=${v.limitingScenario} curve=${v.curve.length} ${r.ms}ms`;
      },
    });
  }
  for (const cap of [100, 1000]) {
    checks.push({
      id: `SS-cap-${cap}`,
      name: `safe size with ${cap} bps exit cap on Max`,
      run: async () => {
        const v = okEnvelope(await call("/v1/safe-size", { method: "POST", body: { address: C.max.address, maxExitSlippageBps: cap }, ip, timeoutMs: 120000 }), "safe-size cap");
        checkSS(v);
        assert(v.maxExitSlippageBps === cap, `cap echoed ${v.maxExitSlippageBps}`);
        return `maxBuySol=${v.maxBuySol}`;
      },
    });
  }
  checks.push({
    id: "SS-monotonic-cap",
    name: "larger exit cap never gives a smaller safe size (Max)",
    run: async () => {
      const a = okEnvelope(await call("/v1/safe-size", { method: "POST", body: { address: C.max.address, maxExitSlippageBps: 100 }, ip, timeoutMs: 120000 }), "cap 100");
      const b = okEnvelope(await call("/v1/safe-size", { method: "POST", body: { address: C.max.address, maxExitSlippageBps: 1000 }, ip, timeoutMs: 120000 }), "cap 1000");
      assert(Number(b.maxBuySol) >= Number(a.maxBuySol) * 0.98, `cap100=${a.maxBuySol} cap1000=${b.maxBuySol}`);
      return `100bps=${a.maxBuySol} SOL, 1000bps=${b.maxBuySol} SOL`;
    },
  });
  checks.push({
    id: "SS-dust",
    name: "safe size on dust pair degrades cleanly",
    run: async () => {
      const r = await call("/v1/safe-size", { method: "POST", body: { address: C.dustPair.address }, ip, timeoutMs: 120000 });
      noServerError(r, "dust safe-size");
      return r.json.ok ? `ok maxBuySol=${r.json.value.maxBuySol}` : `clean error ${r.json.error.code}`;
    },
  });
  return checks;
}

// ---------------------------------------------------------------- confidence / analytics
function confidence() {
  const checks = [];
  const ip = ipFor(4, 1);
  for (const coin of [C.max, C.gme, C.san, C.pumpCurve, C.fartPair]) {
    checks.push({
      id: `CA-enrich-${coin.address.slice(0, 6)}`,
      name: `enrich holders + exclusions + sell likelihood on ${coin.name}`,
      run: async () => {
        let v, r;
        for (let i = 0; i < 3; i++) {
          r = await call("/v1/live/enrich", { method: "POST", body: { address: coin.address }, ip, timeoutMs: 90000 });
          v = okEnvelope(r, "enrich");
          if ((v.snapshot?.holders ?? []).length) break;
          await sleep(2000);
        }
        const hs = v.snapshot?.holders ?? [];
        assert(hs.length > 0, `no holders: ${v.freshness?.holders?.reason ?? v.freshness?.holders?.status}`);
        const withLikelihood = hs.filter((h) => h.sellLikelihood === null || (Number.isInteger(h.sellLikelihood) && h.sellLikelihood >= 0 && h.sellLikelihood <= 100));
        assert(withLikelihood.length === hs.length, "sellLikelihood missing or out of range on some holders");
        const ex = v.snapshot?.excluded ?? [];
        for (const e of ex) assert(e.excludedFromSellImpact === true, "excluded row not flagged");
        return `holders=${hs.length} excluded=${ex.length} [${ex.map((e) => e.exclusionKind).join(",")}] likelihoods=${hs.slice(0, 5).map((h) => h.sellLikelihood).join(",")} ${r.ms}ms`;
      },
    });
    checks.push({
      id: `CA-enrich-get-${coin.address.slice(0, 6)}`,
      name: `GET enrich on ${coin.name}`,
      run: async () => {
        const r = await call(`/v1/live/${coin.address}/enrich`, { ip, timeoutMs: 90000 });
        assert(r.status === 200 && r.json?.ok === true, `HTTP ${r.status} ${r.json?.error?.message ?? ""}`);
      },
    });
    checks.push({
      id: `CA-confidence-${coin.address.slice(0, 6)}`,
      name: `wallet confidence on ${coin.name}`,
      run: async () => {
        const hs = await topHolders(coin.address, ip, 3);
        const body = hs.length ? { address: coin.address, wallets: hs } : { address: coin.address };
        const r = await call("/v1/wallet-confidence", { method: "POST", body, ip, timeoutMs: 90000 });
        const v = okEnvelope(r, "confidence");
        const ws = v.wallets ?? [];
        assert(ws.length > 0, "no wallet scores");
        for (const w of ws) assert(w.score === null || (finite(w.score) && w.score >= 0 && w.score <= 100), `score ${w.score} out of range`);
        return `scores=${ws.map((w) => (w.score === null ? "null" : w.score)).join(",")} ${r.ms}ms`;
      },
    });
    checks.push({
      id: `CA-wallet-analytics-${coin.address.slice(0, 6)}`,
      name: `wallet analytics + SOL flow on ${coin.name}`,
      run: async () => {
        const hs = await topHolders(coin.address, ip, 2);
        const body = hs.length ? { address: coin.address, wallets: hs } : { address: coin.address };
        const r = await call("/v1/wallet-analytics", { method: "POST", body, ip, timeoutMs: 120000 });
        assert(r.status === 200 && r.json?.ok === true, `HTTP ${r.status} ${r.json?.error?.code ?? ""} ${r.json?.error?.message ?? r.error ?? ""}`);
        const ws = r.json.value.wallets ?? [];
        const flows = ws.reduce((n, w) => n + (w.solFlows?.length ?? 0), 0);
        const trades = ws.reduce((n, w) => n + (w.trades?.length ?? 0), 0);
        return `wallets=${ws.length} trades=${trades} solFlowHops=${flows} helius=${r.json.value.heliusUsed} ${r.ms}ms`;
      },
    });
  }
  for (const coin of [C.max, C.gme, C.fartMint]) {
    checks.push({
      id: `CA-token-analytics-${coin.address.slice(0, 6)}`,
      name: `token analytics on ${coin.name}`,
      run: async () => {
        const r = await call(`/v1/token-analytics?mint=${coin.address}`, { ip, timeoutMs: 120000 });
        const v = okEnvelope(r, "token-analytics");
        return `keys=${Object.keys(v).slice(0, 8).join(",")} ${r.ms}ms`;
      },
    });
  }
  checks.push({
    id: "CA-confidence-get",
    name: "wallet confidence via GET",
    run: async () => {
      const hs = await topHolders(C.max.address, ip, 1);
      const q = hs.length ? `&wallets=${hs[0]}` : "";
      okEnvelope(await call(`/v1/wallet-confidence?address=${C.max.address}${q}`, { ip, timeoutMs: 90000 }), "confidence GET");
    },
  });
  checks.push({
    id: "CA-watch-rules",
    name: "watch-rules accepts an alert rule (alerts only)",
    run: async () => {
      const hs = await topHolders(C.max.address, ip, 1);
      const r = await call("/v1/watch-rules", { method: "POST", body: { address: C.max.address, mint: C.max.mint, wallets: hs, rules: hs.map((w) => ({ wallet: w, minSupplyShareBps: 10, windowSeconds: 60 })) }, ip, timeoutMs: 60000 });
      noServerError(r, "watch-rules");
      return r.json.ok ? "ok" : `clean error ${r.json.error.code}: ${r.json.error.message}`;
    },
  });
  return checks;
}

// ---------------------------------------------------------------- SSE alerts
function sseAlerts() {
  const checks = [];
  const ip = ipFor(5, 1);
  checks.push({
    id: "SSE-sells-connect",
    name: "sell alert SSE connects and sends ready",
    run: async () => {
      const hs = await topHolders(C.max.address, ip, 3);
      const r = await sse(`/v1/wallet-watch/sells/subscribe?address=${C.max.address}&wallets=${hs.join(",")}`, { ip, timeoutMs: 30000 });
      assert(r.status === 200, `HTTP ${r.status} ${r.error ?? ""}`);
      assert(r.ctype.includes("text/event-stream"), `content-type ${r.ctype}`);
      const ready = r.events.find((e) => e.event === "ready");
      assert(ready, `no ready event; got ${r.events.map((e) => e.event).join(",") || "none"}`);
      return `first event ${r.firstEventMs}ms, events=${r.events.map((e) => e.event).join(",")}`;
    },
  });
  checks.push({
    id: "SSE-sells-heartbeat-or-sell",
    name: "sell alert SSE stays open for heartbeat/sell events",
    run: async () => {
      const hs = await topHolders(C.fartMint.address, ip, 3);
      const r = await sse(`/v1/wallet-watch/sells/subscribe?address=${C.fartMint.address}&wallets=${hs.join(",")}`, { ip, timeoutMs: 40000, until: (ev) => ev.some((e) => e.event === "heartbeat" || e.event === "sell") });
      assert(r.status === 200 && r.ctype.includes("text/event-stream"), `HTTP ${r.status} ${r.ctype}`);
      assert(r.events.some((e) => e.event === "ready"), "no ready event");
      const later = r.events.filter((e) => e.event === "heartbeat" || e.event === "sell");
      return later.length ? `${later.map((e) => e.event).join(",")} after ready` : `ready only within ${r.ms}ms (heartbeat interval is 15s)`;
    },
  });
  checks.push({
    id: "SSE-sells-resume",
    name: "sell alert SSE accepts Last-Event-ID resume",
    run: async () => {
      const hs = await topHolders(C.max.address, ip, 2);
      const first = await sse(`/v1/wallet-watch/sells/subscribe?address=${C.max.address}&wallets=${hs.join(",")}`, { ip, timeoutMs: 30000 });
      const id = first.events.find((e) => e.event === "ready")?.id;
      assert(id, "ready event has no id");
      const r = await sse(`/v1/wallet-watch/sells/subscribe?address=${C.max.address}&wallets=${hs.join(",")}`, { ip, timeoutMs: 30000, headers: { "last-event-id": id } });
      assert(r.status === 200 && r.events.some((e) => e.event === "ready"), `resume failed HTTP ${r.status}`);
      return `resumed from ${id}`;
    },
  });
  for (const coin of [C.max, C.pumpCurve, C.gme]) {
    checks.push({
      id: `SSE-sells-poll-${coin.address.slice(0, 6)}`,
      name: `sell alert polling fallback on ${coin.name}`,
      run: async () => {
        const hs = await topHolders(coin.address, ip, 3);
        const r = await call(`/v1/wallet-watch/sells?address=${coin.address}&wallets=${hs.join(",")}`, { ip, timeoutMs: 60000 });
        const v = okEnvelope(r, "sells poll");
        assert(Array.isArray(v.sells), "sells array missing");
        assert(typeof v.cursor === "string", "cursor missing");
        return `sells=${v.sells.length} target=${v.targetLatencyMs}ms ${r.ms}ms`;
      },
    });
  }
  checks.push({
    id: "SSE-sells-poll-post",
    name: "sell alert polling via POST",
    run: async () => {
      const hs = await topHolders(C.max.address, ip, 2);
      const v = okEnvelope(await call("/v1/wallet-watch/sells", { method: "POST", body: { address: C.max.address, wallets: hs }, ip, timeoutMs: 60000 }), "sells POST");
      assert(Array.isArray(v.sells), "sells array missing");
    },
  });
  checks.push({
    id: "SSE-live-subscribe",
    name: "live snapshot SSE /v1/live/:address/subscribe",
    run: async () => {
      const r = await sse(`/v1/live/${C.max.address}/subscribe`, { ip, timeoutMs: 45000 });
      assert(r.status === 200, `HTTP ${r.status} ${r.error ?? ""}`);
      assert(r.ctype.includes("text/event-stream"), `content-type ${r.ctype}`);
      assert(r.events.length > 0, `no events within ${r.ms}ms`);
      return `${r.events.length} events, first ${r.firstEventMs}ms`;
    },
  });
  checks.push({
    id: "SSE-sells-bad-mint",
    name: "sell alert SSE with bad mint returns error envelope",
    run: async () => {
      const r = await sse("/v1/wallet-watch/sells/subscribe?address=not-a-mint&wallets=", { ip, timeoutMs: 30000 });
      assert(r.status >= 400 && r.status < 500, `HTTP ${r.status}`);
      assert(r.json?.ok === false, "expected error envelope");
    },
  });
  checks.push({
    id: "SSE-wallet-watch",
    name: "wallet-watch tape on Max",
    run: async () => {
      const hs = await topHolders(C.max.address, ip, 2);
      const r = await call("/v1/wallet-watch", { method: "POST", body: { address: C.max.address, wallets: hs }, ip, timeoutMs: 90000 });
      noServerError(r, "wallet-watch");
      return r.json.ok ? `ok ${r.ms}ms` : `clean error ${r.json.error.code}`;
    },
  });
  return checks;
}

// ---------------------------------------------------------------- edge cases
function edge() {
  const checks = [];
  const ip = ipFor(6, 1);
  const bad = [
    ["empty", ""],
    ["garbage", "not-a-solana-address"],
    ["short", "abc123"],
    ["non-base58", "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl"],
    ["too-long", "1".repeat(60)],
    ["html", "<script>alert(1)</script>"],
    ["valid-but-unknown", "11111111111111111111111111111112"],
  ];
  for (const [label, address] of bad) {
    checks.push({
      id: `ED-resolve-${label}`,
      name: `resolve rejects/handles bad address (${label})`,
      run: async () => {
        const r = await call("/v1/resolve", { method: "POST", body: { address }, ip, timeoutMs: 60000 });
        const e = errEnvelope(r, "resolve bad");
        return `HTTP ${r.status} ${e.code}`;
      },
    });
  }
  for (const [label, address] of bad.slice(0, 5)) {
    checks.push({
      id: `ED-load-${label}`,
      name: `load rejects bad address (${label})`,
      run: async () => {
        const r = await call("/v1/live/load", { method: "POST", body: { address }, ip, timeoutMs: 60000 });
        const e = errEnvelope(r, "load bad");
        return `HTTP ${r.status} ${e.code}`;
      },
    });
  }
  checks.push({
    id: "ED-resolve-nobody",
    name: "resolve POST without JSON body",
    run: async () => { errEnvelope(await call("/v1/resolve", { method: "POST", body: "{bad json", ip }), "nobody", ["invalid-request"]); },
  });
  checks.push({
    id: "ED-load-nobody",
    name: "load POST without address",
    run: async () => { errEnvelope(await call("/v1/live/load", { method: "POST", body: {}, ip }), "no address", ["invalid-request"]); },
  });
  checks.push({
    id: "ED-wallet-as-mint",
    name: "a wallet address (not a mint) is handled without 5xx",
    run: async () => {
      const r = await call("/v1/resolve", { method: "POST", body: { address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" }, ip, timeoutMs: 60000 });
      noServerError(r, "wallet address");
      return r.json.ok ? `resolved as ${r.json.value.inputKind}` : `clean error ${r.json.error.code}`;
    },
  });
  checks.push({
    id: "ED-sol-mint",
    name: "wrapped SOL mint is handled without 5xx",
    run: async () => {
      const r = await call("/v1/live/load", { method: "POST", body: { address: "So11111111111111111111111111111111111111112" }, ip, timeoutMs: 60000 });
      noServerError(r, "SOL mint");
      return r.json.ok ? "ok" : `clean error ${r.json.error.code}`;
    },
  });
  const wiBad = [
    ["nobody", "{bad", null],
    ["bad-address", { address: "zzz", preset: "supply-share", shareSoldBps: 500 }, null],
    ["share-0", { address: C.max.address, preset: "supply-share", shareSoldBps: 0 }, ["invalid-request"]],
    ["share-10001", { address: C.max.address, preset: "supply-share", shareSoldBps: 10001 }, ["invalid-request"]],
    ["share-float", { address: C.max.address, preset: "supply-share", shareSoldBps: 12.5 }, ["invalid-request"]],
    ["share-string", { address: C.max.address, preset: "supply-share", shareSoldBps: "500" }, ["invalid-request"]],
    ["bad-preset", { address: C.max.address, preset: "top-3-holders", shareSoldBps: 10000 }, ["invalid-request"]],
    ["bad-mode", { address: C.max.address, preset: "top-5-holders", shareSoldBps: 10000, mode: "yolo" }, ["invalid-request"]],
    ["bad-wallet", { address: C.max.address, wallets: ["nope"], shareSoldBps: 10000 }, ["invalid-request"]],
    ["missing-share", { address: C.max.address, preset: "top-5-holders" }, ["invalid-request"]],
    ["negative-duration", { address: C.max.address, preset: "top-5-holders", shareSoldBps: 10000, mode: "twap", durationMinutes: -5 }, null],
  ];
  for (const [label, body, codes] of wiBad) {
    checks.push({
      id: `ED-whatif-${label}`,
      name: `what-if rejects bad input (${label})`,
      run: async () => {
        const r = await call("/v1/what-if", { method: "POST", body, ip, timeoutMs: 60000 });
        const e = errEnvelope(r, "what-if bad", codes ?? undefined);
        return `HTTP ${r.status} ${e.code}`;
      },
    });
  }
  const ssBad = [
    ["bad-address", { address: "zzz" }],
    ["cap-0", { address: C.max.address, maxExitSlippageBps: 0 }],
    ["cap-negative", { address: C.max.address, maxExitSlippageBps: -10 }],
    ["cap-huge", { address: C.max.address, maxExitSlippageBps: 100000 }],
    ["nobody", "{bad"],
  ];
  for (const [label, body] of ssBad) {
    checks.push({
      id: `ED-safesize-${label}`,
      name: `safe size rejects bad input (${label})`,
      run: async () => {
        const r = await call("/v1/safe-size", { method: "POST", body, ip, timeoutMs: 60000 });
        const e = errEnvelope(r, "safe-size bad");
        return `HTTP ${r.status} ${e.code}`;
      },
    });
  }
  checks.push({
    id: "ED-confidence-bad-wallet",
    name: "confidence rejects bad wallet",
    run: async () => { errEnvelope(await call("/v1/wallet-confidence", { method: "POST", body: { address: C.max.address, wallets: ["bad"] }, ip, timeoutMs: 60000 }), "confidence bad"); },
  });
  checks.push({
    id: "ED-analytics-bad-mint",
    name: "wallet analytics rejects bad mint",
    run: async () => { errEnvelope(await call("/v1/wallet-analytics", { method: "POST", body: { address: "bad" }, ip, timeoutMs: 60000 }), "analytics bad"); },
  });
  checks.push({
    id: "ED-token-analytics-bad-mint",
    name: "token analytics rejects bad mint",
    run: async () => { errEnvelope(await call("/v1/token-analytics?mint=bad", { ip, timeoutMs: 60000 }), "token analytics bad"); },
  });
  checks.push({
    id: "ED-unknown-route",
    name: "unknown /v1 route returns 404, not 5xx",
    run: async () => {
      const r = await call("/v1/does-not-exist", { ip });
      assert(r.status === 404, `HTTP ${r.status}`);
    },
  });
  checks.push({
    id: "ED-method-not-allowed",
    name: "GET on POST-only /v1/what-if does not 5xx",
    run: async () => {
      const r = await call("/v1/what-if", { ip });
      assert(r.status !== 0 && r.status < 500, `HTTP ${r.status}`);
      return `HTTP ${r.status}`;
    },
  });
  return checks;
}

// ---------------------------------------------------------------- infra
function infra() {
  const checks = [];
  const ip = ipFor(7, 1);
  const EXT = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  checks.push({
    id: "IN-health",
    name: "GET /v1/health",
    run: async () => {
      const r = await call("/v1/health", { ip });
      const v = okEnvelope(r, "health");
      assert(v.status === "ok" && v.readOnly === true, "health payload unexpected");
      return `contract ${v.contractVersion} ${r.ms}ms`;
    },
  });
  checks.push({
    id: "IN-engine",
    name: "GET /v1/engine capability flags",
    run: async () => {
      const v = okEnvelope(await call("/v1/engine", { ip }), "engine");
      const caps = v.capabilities ?? {};
      for (const k of ["whatIfModes", "safeSize", "sellAlertStream", "nonSellerExclusions", "sellLikelihood"]) assert(k in caps, `capability ${k} missing`);
      assert(v.engine?.wallet === false && v.engine?.transactions === false, "engine flags not read-only");
      return JSON.stringify(caps);
    },
  });
  checks.push({
    id: "IN-health-latency",
    name: "health responds quickly (p50 of 10 < 1s)",
    run: async () => {
      const ms = [];
      for (let i = 0; i < 10; i++) ms.push((await call("/v1/health", { ip })).ms);
      ms.sort((a, b) => a - b);
      assert(ms[5] < 1000, `p50 ${ms[5]}ms`);
      return `p50=${ms[5]}ms max=${ms[9]}ms`;
    },
  });
  const corsRoutes = ["/v1/resolve", "/v1/live/load", "/v1/live/enrich", "/v1/what-if", "/v1/safe-size", "/v1/wallet-confidence", "/v1/wallet-analytics", "/v1/token-analytics", "/v1/wallet-watch/sells", "/v1/wallet-watch/sells/subscribe", "/v1/health", "/v1/engine"];
  for (const p of corsRoutes) {
    checks.push({
      id: `IN-cors-preflight-${p.replace(/\/v1\//, "").replace(/\//g, "-")}`,
      name: `CORS preflight from Chrome extension origin on ${p}`,
      run: async () => {
        const r = await call(p, { method: "OPTIONS", headers: { origin: EXT, "access-control-request-method": "POST", "access-control-request-headers": "content-type" }, ip, raw: true });
        assert(r.status === 204 || r.status === 200, `HTTP ${r.status}`);
        assert(r.headers.get("access-control-allow-origin") === EXT, `ACAO ${r.headers.get("access-control-allow-origin")}`);
        const m = r.headers.get("access-control-allow-methods") || "";
        assert(/POST/.test(m) && /GET/.test(m), `methods ${m}`);
        return `HTTP ${r.status}`;
      },
    });
  }
  checks.push({
    id: "IN-cors-actual-ext",
    name: "actual POST from extension origin carries ACAO",
    run: async () => {
      const r = await call("/v1/resolve", { method: "POST", body: { address: C.san.address }, headers: { origin: EXT }, ip, timeoutMs: 60000 });
      assert(r.headers.get("access-control-allow-origin") === EXT, `ACAO ${r.headers.get("access-control-allow-origin")}`);
    },
  });
  checks.push({
    id: "IN-cors-localhost",
    name: "localhost web origin allowed",
    run: async () => {
      const o = "http://localhost:5321";
      const r = await call("/v1/what-if", { method: "OPTIONS", headers: { origin: o, "access-control-request-method": "POST" }, ip, raw: true });
      assert(r.headers.get("access-control-allow-origin") === o, `ACAO ${r.headers.get("access-control-allow-origin")}`);
    },
  });
  checks.push({
    id: "IN-cors-disallowed",
    name: "unknown web origin is not granted ACAO",
    run: async () => {
      const o = "https://evil.example";
      const r = await call("/v1/resolve", { method: "OPTIONS", headers: { origin: o, "access-control-request-method": "POST" }, ip, raw: true });
      const acao = r.headers.get("access-control-allow-origin");
      assert(acao !== o && acao !== "*", `disallowed origin granted ACAO=${acao}`);
      return `HTTP ${r.status} ACAO=${acao}`;
    },
  });
  checks.push({
    id: "IN-cors-last-event-id",
    name: "preflight allows Last-Event-ID header",
    run: async () => {
      const r = await call("/v1/wallet-watch/sells/subscribe", { method: "OPTIONS", headers: { origin: EXT, "access-control-request-method": "GET", "access-control-request-headers": "last-event-id" }, ip, raw: true });
      const h = (r.headers.get("access-control-allow-headers") || "").toLowerCase();
      assert(h.includes("last-event-id"), `allow-headers ${h}`);
    },
  });
  checks.push({
    id: "IN-burst-health-100",
    name: "burst: 100 simultaneous /v1/health",
    run: async () => {
      const t0 = Date.now();
      const rs = await Promise.all(Array.from({ length: 100 }, () => call("/v1/health", { ip: ipFor(7, 2), timeoutMs: 30000 })));
      const ok = rs.filter((r) => r.status === 200 && r.json?.ok).length;
      const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
      assert(ok === 100, `${ok}/100 succeeded; statuses ${[...new Set(rs.map((r) => r.status))].join(",")}`);
      return `100/100 ok, wall ${Date.now() - t0}ms, p50=${ms[49]}ms p95=${ms[94]}ms max=${ms[99]}ms`;
    },
  });
  checks.push({
    id: "IN-burst-resolve-40",
    name: "burst: 40 simultaneous resolve across coins",
    run: async () => {
      const coins = [C.max, C.gme, C.san, C.pumpCurve, C.fartPair, C.dupe, C.launchlab, C.bonk];
      const t0 = Date.now();
      const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => call("/v1/resolve", { method: "POST", body: { address: coins[i % coins.length].address }, ip: ipFor(7, 3), timeoutMs: 90000 })));
      const ok = rs.filter((r) => r.json?.ok).length;
      const r429 = rs.filter((r) => r.status === 429).length;
      const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
      assert(ok + r429 === 40 && rs.every((r) => r.status < 500), `${ok} ok, ${r429} 429, statuses ${[...new Set(rs.map((r) => r.status))].join(",")}`);
      assert(ok >= 36, `only ${ok}/40 ok (${r429} rate-limited)`);
      return `${ok}/40 ok, ${r429} x 429, wall ${Date.now() - t0}ms, p50=${ms[19]}ms p95=${ms[37]}ms max=${ms[39]}ms`;
    },
  });
  checks.push({
    id: "IN-burst-mixed-30",
    name: "burst: 30 simultaneous mixed what-if / load / safe-size",
    run: async () => {
      const jobs = [];
      const coins = [C.max, C.san, C.fartMint, C.pumpCurve, C.gme];
      for (let i = 0; i < 30; i++) {
        const coin = coins[i % coins.length];
        const k = i % 3;
        if (k === 0) jobs.push(call("/v1/what-if", { method: "POST", body: { address: coin.address, preset: "supply-share", shareSoldBps: 500 }, ip: ipFor(7, 4), timeoutMs: 120000 }));
        else if (k === 1) jobs.push(call("/v1/live/load", { method: "POST", body: { address: coin.address, candleLimit: 50 }, ip: ipFor(7, 4), timeoutMs: 120000 }));
        else jobs.push(call("/v1/safe-size", { method: "POST", body: { address: coin.address }, ip: ipFor(7, 4), timeoutMs: 120000 }));
      }
      const t0 = Date.now();
      const rs = await Promise.all(jobs);
      const ok = rs.filter((r) => r.json?.ok).length;
      const r429 = rs.filter((r) => r.status === 429).length;
      const err5 = rs.filter((r) => r.status >= 500 || r.status === 0).length;
      const clean4 = rs.filter((r) => r.status >= 400 && r.status < 500 && r.status !== 429).length;
      const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
      assert(err5 === 0, `${err5} server errors/timeouts; statuses ${rs.map((r) => r.status).join(",")}`);
      return `${ok} ok, ${clean4} clean 4xx, ${r429} x 429, wall ${Date.now() - t0}ms, p50=${ms[14]}ms p95=${ms[28]}ms max=${ms[29]}ms`;
    },
  });
  checks.push({
    id: "IN-burst-sse-10",
    name: "burst: 10 simultaneous sell-alert SSE connections",
    run: async () => {
      const hs = await topHolders(C.max.address, ip, 2);
      const t0 = Date.now();
      const rs = await Promise.all(Array.from({ length: 10 }, () => sse(`/v1/wallet-watch/sells/subscribe?address=${C.max.address}&wallets=${hs.join(",")}`, { ip: ipFor(7, 5), timeoutMs: 30000 })));
      const ok = rs.filter((r) => r.status === 200 && r.events.some((e) => e.event === "ready")).length;
      assert(ok === 10, `${ok}/10 streams ready; statuses ${rs.map((r) => r.status).join(",")}`);
      return `10/10 ready, wall ${Date.now() - t0}ms`;
    },
  });
  checks.push({
    id: "IN-rate-limit",
    name: "rate limit returns 429 + Retry-After after the window max",
    run: async () => {
      const rip = "10.99.99.1";
      let firstLimited = -1;
      let limited = null;
      let sent = 0;
      for (let i = 0; i < 200; i++) {
        const r = await call("/v1/engine", { ip: rip, expect429: true, timeoutMs: 20000 });
        sent++;
        if (r.status === 429) { firstLimited = i + 1; limited = r; break; }
      }
      assert(limited, `no 429 after ${sent} requests from one client`);
      assert(limited.json?.error?.code === "rate-limited", `429 body ${(limited.text || "").slice(0, 120)}`);
      assert(limited.headers.get("retry-after"), "Retry-After header missing");
      const h = await call("/v1/health", { ip: rip, expect429: true });
      assert(h.status === 200, `health was rate-limited (HTTP ${h.status})`);
      return `429 on request #${firstLimited}, Retry-After=${limited.headers.get("retry-after")}s; health exempt`;
    },
  });
  checks.push({
    id: "IN-no-store",
    name: "/v1 responses are Cache-Control: no-store",
    run: async () => {
      const r = await call("/v1/engine", { ip });
      assert(/no-store/.test(r.headers.get("cache-control") || ""), `cache-control ${r.headers.get("cache-control")}`);
    },
  });
  return checks;
}

// ---------------------------------------------------------------- extension / static
function extension() {
  const checks = [];
  const ip = ipFor(8, 1);
  const ext = path.join(REPO, "extension");
  const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
  checks.push({
    id: "EX-manifest",
    name: "extension manifest is MV3 and references existing files",
    run: async () => {
      const m = readJson(path.join(ext, "manifest.json"));
      assert(m.manifest_version === 3, "not MV3");
      const files = new Set();
      for (const cs of m.content_scripts ?? []) for (const f of [...(cs.js ?? []), ...(cs.css ?? [])]) files.add(f);
      if (m.background?.service_worker) files.add(m.background.service_worker);
      if (m.action?.default_popup) files.add(m.action.default_popup);
      for (const f of files) assert(fs.existsSync(path.join(ext, f)), `missing ${f}`);
      return `${m.name} v${m.version}; files=${[...files].join(",")}`;
    },
  });
  checks.push({
    id: "EX-matches",
    name: "extension matches terminals (Axiom, GMGN, Dexscreener, fomo, pump.fun)",
    run: async () => {
      const m = readJson(path.join(ext, "manifest.json"));
      const matches = (m.content_scripts ?? []).flatMap((cs) => cs.matches ?? []);
      for (const host of ["axiom.trade", "gmgn.ai", "dexscreener.com", "fomo.family"]) assert(matches.some((x) => x.includes(host)), `no match for ${host}`);
      assert(matches.some((x) => x.includes("pump.fun")), "no match for pump.fun");
      return [...new Set(matches)].join(" ");
    },
  });
  checks.push({
    id: "EX-no-wallet-perms",
    name: "extension asks for no wallet/tabs/scripting permissions",
    run: async () => {
      const m = readJson(path.join(ext, "manifest.json"));
      const perms = [...(m.permissions ?? []), ...(m.optional_permissions ?? [])];
      for (const p of perms) assert(["storage"].includes(p), `unexpected permission ${p}`);
      return `permissions=${perms.join(",")}`;
    },
  });
  checks.push({
    id: "EX-syntax",
    name: "extension scripts parse",
    run: async () => {
      const files = fs.readdirSync(ext).filter((f) => f.endsWith(".js"));
      for (const f of files) {
        const src = fs.readFileSync(path.join(ext, f), "utf8");
        try { new Function(src); } catch (e) {
          // module syntax? try vm.SourceTextModule not available; report
          throw new Error(`${f}: ${e.message}`);
        }
      }
      return `${files.length} scripts parse`;
    },
  });
  checks.push({
    id: "EX-readonly-source",
    name: "extension has no signing or sendTransaction path",
    run: async () => {
      const files = fs.readdirSync(ext).filter((f) => f.endsWith(".js"));
      const hits = [];
      for (const f of files) {
        const src = fs.readFileSync(path.join(ext, f), "utf8");
        for (const pat of ["signTransaction", "signAllTransactions", "sendTransaction", "signAndSendTransaction"]) if (src.includes(pat)) hits.push(`${f}:${pat}`);
      }
      assert(hits.length === 0, hits.join(", "));
    },
  });
  for (const p of ["/", "/panel", `/panel?token=${C.max.address}`, "/overlay-demo", `/overlay-demo?token=${C.pumpCurve.address}`]) {
    checks.push({
      id: `EX-page-${p.replace(/[^a-z0-9]+/gi, "-").replace(/-$/, "") || "root"}`,
      name: `page ${p} renders`,
      run: async () => {
        const r = await call(p, { ip, raw: true, timeoutMs: 90000 });
        assert(r.status === 200, `HTTP ${r.status}`);
        assert(/<html/i.test(r.text), "not HTML");
        return `${r.ms}ms`;
      },
    });
  }
  for (const f of ["content.js", "panel.css", "client.js", "bridge.js"]) {
    checks.push({
      id: `EX-asset-${f}`,
      name: `overlay-demo serves extension asset ${f}`,
      run: async () => {
        const r = await call(`/overlay-demo/assets/${f}`, { ip, raw: true });
        assert(r.status === 200 && r.text.length > 0, `HTTP ${r.status}`);
      },
    });
  }
  checks.push({
    id: "EX-api-doc",
    name: "repo has README and package scripts",
    run: async () => {
      assert(fs.existsSync(path.join(REPO, "README.md")), "README.md missing");
      const pkg = readJson(path.join(REPO, "package.json"));
      assert(pkg.scripts?.dev && pkg.scripts?.build, "dev/build scripts missing");
      return `scripts=${Object.keys(pkg.scripts).join(",")}`;
    },
  });
  return checks;
}

export const SHARDS = {
  "resolve-load": resolveLoad,
  "what-if": whatIf,
  "safe-size": safeSize,
  "confidence-analytics": confidence,
  "sse-alerts": sseAlerts,
  "edge-cases": edge,
  "infra": infra,
  "extension-static": extension,
};
