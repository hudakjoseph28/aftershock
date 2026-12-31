(() => {
  // Default API: the hosted Aftershock app. Dev override (hidden, no UI): chrome.storage.local.set({ base: "http://127.0.0.1:5321" }) in the extension service worker console.
  const base = "https://aftershock-solana.vercel.app";
  const isPump = (hostname) =>
    hostname === "pump.fun" || hostname.endsWith(".pump.fun");
  function detect(url) {
    const { hostname, pathname, searchParams } = new URL(url);
    const on = (domain) =>
      hostname === domain || hostname.endsWith("." + domain);
    if (isPump(hostname))
      return (
        pathname.match(/^\/coin\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?$/)?.[1] ?? ""
      );
    let match;
    if (
      on("axiom.trade") &&
      /^(sol|solana)$/i.test(searchParams.get("chain") ?? "sol")
    )
      match = pathname.match(/^\/(?:meme|t|token)\/([^/]+)\/?$/i);
    if (on("fomo.family"))
      match = pathname.match(/^\/(?:tokens|x)\/solana\/([^/]+)\/?$/i);
    if (on("gmgn.ai"))
      match = pathname.match(/^\/sol\/token\/(?:[^/]+_)?([^/]+)\/?$/i);
    if (on("dexscreener.com"))
      match = pathname.match(/^\/solana\/([^/]+)\/?$/i);
    const value = match?.[1] ?? "";
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$|^[1-9a-z]{32,44}$/.test(value)
      ? value
      : "";
  }
  async function request(root, path, body) {
    if (
      ![
        "engine",
        "safe-size",
        "resolve",
        "live/load",
        "live/enrich",
        "what-if",
        "wallet-confidence",
        "wallet-analytics",
        "wallet-watch",
        "watch-rules",
      ].includes(path)
    )
      throw Error("Unsupported route");
    let res;
    try {
      res = await fetch(root + "/v1/" + path, {
        method: path === "engine" ? "GET" : "POST",
        credentials: "omit",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000),
      });
    } catch (e) {
      return {
        error:
          e.name === "TimeoutError" ? "Request timed out" : "API unreachable",
        offline: e instanceof TypeError,
      };
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok !== true)
      return {
        error: data?.error?.message || "API response " + res.status,
        status: res.status,
        offline: res.status === 404,
      };
    return { value: data.value };
  }
  function modeFields(mode, chunkCount, durationMinutes, partialShareBps) {
    if (mode === "partial") return { mode, partialShareBps };
    if (mode === "twap")
      return { mode, chunkCount, durationMinutes, shareSoldBps: 10000 };
    return { mode: "instant", shareSoldBps: 10000 };
  }

  function projection(q) {
    const path = q.mode && q.candlePaths?.[q.mode];
    return path?.length ? path : q.candles || [];
  }

  function chunkImpact(q) {
    if (q.mode !== "twap" || !q.chunks?.length) return "";
    let previous = Number(q.before.priceQuote);
    const moves = [];
    for (const chunk of q.chunks) {
      const next = Number(chunk.priceAfter);
      if (!(previous > 0) || !(next > 0)) return "";
      moves.push(100 * (next / previous - 1));
      previous = next;
    }
    return (
      "Largest chunk drop · " + Math.abs(Math.min(0, ...moves)).toFixed(2) + "%"
    );
  }

  function exclusions(snapshot) {
    const excluded = new Map();
    for (const row of [
      ...snapshot.holders.filter(
        (h) => h.isPoolInventory || h.excludedFromSellImpact,
      ),
      ...(snapshot.excludedInventory || []),
      ...(snapshot.excluded || []),
    ]) {
      const wallet = row.owner || row.wallet;
      if (!wallet) continue;
      const kind =
        row.exclusionKind ||
        row.reason ||
        (row.isPoolInventory ? "pool-vault" : "");
      const reason = kind
        .replaceAll("-", " ")
        .replace(/^\w/, (c) => c.toUpperCase())
        .replace(/^Cex /, "CEX ")
        .replace(/^Lp /, "LP ")
        .replace(/^Damm /, "DAMM ");
      const label = row.label || excluded.get(wallet);
      excluded.set(
        wallet,
        [
          label,
          reason && label?.toLowerCase() !== reason.toLowerCase() ? reason : "",
        ]
          .filter(Boolean)
          .join(" · ") || "Excluded",
      );
    }
    return excluded;
  }

  function sellText(sell, balance) {
    // supplyShareBps is relative to the entire mint, never the wallet.
    const share = (Number(sell.tokenAmount) / Number(balance)) * 100;
    const bag =
      share > 0 && share <= 100
        ? "≈" + Number(share.toPrecision(3)) + "% of bag"
        : "Bag % unknown";
    const out =
      sell.solOut != null
        ? sell.solOut + " SOL"
        : sell.quoteAmount != null && sell.quoteAsset
          ? sell.quoteAmount + " " + sell.quoteAsset
          : "— SOL";
    return bag + " · " + out + " out";
  }

  // Shared by the extension worker and the same-origin panel.
  function watchSells(root, address, wallets, receive, signal, resume = "") {
    if (!wallets.length || signal.aborted) return;
    let retryAt = 0;
    let cursor = resume,
      stream,
      timer,
      legacy = false,
      failures = 0;
    const seen = new Set(),
      since = Math.floor(Date.now() / 1000);
    const url = (path) => {
      const params = new URLSearchParams({
        address,
        wallets: wallets.join(","),
      });
      if (cursor) params.set("cursor", cursor);
      return root + "/v1/wallet-watch/" + path + "?" + params;
    };
    function deliver(sell, fromPoll = false) {
      if (
        sell.side !== "sell" ||
        !wallets.includes(sell.wallet) ||
        (sell.mint && sell.mint !== address)
      )
        return;
      const id =
        sell.cursor ||
        [
          sell.txHash,
          sell.tradeId || sell.id,
          sell.wallet,
          sell.timestampUnix,
        ].join("/");
      if (
        seen.has(id) ||
        (fromPoll && !cursor && !resume && sell.timestampUnix < since)
      )
        return;
      seen.add(id);
      if (seen.size > 250) seen.delete(seen.values().next().value);
      receive({ sell, cursor });
    }
    function close() {
      clearTimeout(timer);
      stream?.close();
      stream = undefined;
    }
    signal.addEventListener("abort", close, { once: true });
    async function poll() {
      if (signal.aborted) return;
      let delay = legacy ? 5000 : 2000;
      try {
        const response = await fetch(url(legacy ? "poll" : "sells"), {
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        });
        if (response.status === 404 && !legacy) {
          legacy = true;
          cursor = "";
          return poll();
        }
        const data = await response.json().catch(() => null);
        if (signal.aborted) return;
        if (response.status === 429)
          delay =
            data?.error?.retryAfterMs ||
            Number(response.headers.get("Retry-After")) * 1000 ||
            delay;
        if (!response.ok || !data?.ok || data.value.mint !== address)
          throw Error();
        const value = data.value;
        for (const sell of value.sells ??
          value.trades ??
          value.wallets?.flatMap((w) => w.trades) ??
          [])
          deliver(sell, true);
        cursor = value.cursor || cursor;
        receive({ cursor, status: "Polling" });
        delay = Math.max(delay, value.pollIntervalMs || 0);
      } catch {
        if (signal.aborted) return;
        receive({ status: "Retrying" });
      }
      timer = setTimeout(
        !legacy &&
          typeof EventSource !== "undefined" &&
          Date.now() + delay >= retryAt &&
          failures < 5
          ? connect
          : poll,
        delay,
      );
    }
    function connect() {
      if (signal.aborted) return;
      try {
        const source = (stream = new EventSource(url("sells/subscribe")));
        for (const type of ["ready", "heartbeat", "sell"])
          source.addEventListener(type, (event) => {
            if (stream !== source) return;
            try {
              const data = JSON.parse(event.data);
              if (data.mint && data.mint !== address) return;
              cursor = data.cursor || event.lastEventId || cursor;
              if (type === "sell") deliver(data);
              else receive({ cursor, status: "Live" });
              if (type !== "ready") failures = 0;
            } catch {
              fallback();
            }
          });
        source.onerror = (event) => {
          if (stream !== source) return;
          let delay;
          try {
            delay = JSON.parse(event.data).retryAfterMs;
          } catch {}
          fallback(delay);
        };
      } catch {
        fallback();
      }
    }
    function fallback(delay = 0) {
      close();
      retryAt = Date.now() + Math.min(5000, 1000 * 2 ** failures);
      failures++;
      timer = setTimeout(poll, delay);
    }
    connect();
  }
  const panelClient = {
    base,
    detect,
    isPump,
    request,
    modeFields,
    projection,
    chunkImpact,
    exclusions,
    sellText,
    watchSells,
  };
  if (typeof module !== "undefined") module.exports = panelClient;
  else globalThis.aftershockClient = panelClient;
})();
