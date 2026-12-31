(() => {
  const script = document.currentScript,
    demo = script?.dataset.aftershock === "demo";
  if (demo && !script.isConnected) return;
  const demoTokens = demo ? JSON.parse(script.dataset.tokens || "[]") : [];
  const client = globalThis.aftershockClient;
  const pump = !demo && client.isPump(location.hostname);
  let base = demo ? location.origin : client.base,
    current,
    session;
  const emit = (type, data) =>
    window.dispatchEvent(
      new CustomEvent("as:" + type, { detail: JSON.stringify(data) }),
    );
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    node.className = cls;
    node.append(...children);
    return node;
  }
  const div = (cls, ...children) => el("div", cls, ...children);
  const btn = (text, click, cls = "", title = "") => {
    const b = el("button", cls, text);
    b.onclick = click;
    if (title) b.title = title;
    return b;
  };
  const short = (w) => w.slice(0, 5) + "…" + w.slice(-4);
  const fmt = (n) =>
    n == null
      ? "—"
      : Number(n).toLocaleString("en-US", {
          notation: "compact",
          maximumSignificantDigits: 4,
        });
  const host = div(""),
    shadow = host.attachShadow({ mode: demo ? "open" : "closed" });
  const css = el("link", "");
  css.rel = "stylesheet";
  css.href = demo
    ? "/overlay-demo/assets/panel.css"
    : chrome.runtime.getURL("panel.css");
  const main = div("main"),
    badge = div("badge"),
    collapse = btn(
      "−",
      () => {
        setCollapsed(!main.hidden);
        fit();
      },
      "icon",
      "Collapse or expand",
    );
  const bar = el(
    "header",
    "row",
    div("mark"),
    el("strong", "grow", "Aftershock"),
    badge,
    btn("↻", () => start(current), "icon refresh", "Refresh analysis"),
    collapse,
  );
  const box = el("section", demo ? "demo" : pump ? "pump" : "", bar, main);
  function setCollapsed(hidden) {
    main.hidden = hidden;
    collapse.textContent = hidden ? "+" : "−";
    collapse.setAttribute("aria-expanded", String(!hidden));
    collapse.setAttribute(
      "aria-label",
      hidden ? "Expand Aftershock" : "Collapse Aftershock",
    );
  }
  box.hidden = true;
  setCollapsed(pump && innerWidth <= 760);
  shadow.append(css, box);
  (demo ? script.parentElement : document.body).append(host);
  function position(x, y) {
    box.style.left =
      Math.max(0, Math.min(innerWidth - box.offsetWidth, x)) + "px";
    box.style.top =
      Math.max(0, Math.min(innerHeight - box.offsetHeight, y)) + "px";
  }
  function fit() {
    if (box.style.left) position(box.offsetLeft, box.offsetTop);
  }
  const observer = new ResizeObserver(fit);
  observer.observe(box);
  window.addEventListener("resize", fit);
  bar.onpointerdown = (e) => {
    if (e.target.closest("button") || e.button !== 0) return;
    const dx = e.clientX - box.offsetLeft,
      dy = e.clientY - box.offsetTop;
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = (m) => position(m.clientX - dx, m.clientY - dy);
  };
  bar.onlostpointercapture = () => (bar.onpointermove = null);
  function drag(button, onDrop) {
    button.onpointerdown = (e) => {
      if (e.button !== 0) return;
      button.setPointerCapture(e.pointerId);
      let chip;
      button.onpointermove = (m) => {
        if (
          !chip &&
          Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > 6
        ) {
          chip = div("chip", "Drop on chart · " + button.textContent);
          shadow.append(chip);
        }
        if (chip) {
          chip.style.left = m.clientX + 12 + "px";
          chip.style.top = m.clientY + 10 + "px";
        }
      };
      button.onpointerup = (m) => {
        if (!chip) return;
        button.onclick = null;
        setTimeout(() => (button.onclick = onDrop), 100);
        const drop = () => onDrop();
        window.addEventListener("as:drop", drop);
        emit("hit", { x: m.clientX, y: m.clientY });
        window.removeEventListener("as:drop", drop);
      };
      button.onlostpointercapture = () => {
        chip?.remove();
        button.onpointermove = null;
      };
    };
  }
  function mini(snapshot, q) {
    const canvas = el("canvas", "");
    canvas.width = 600;
    canvas.height = 180;
    const ctx = canvas.getContext("2d");
    const bars = snapshot.candles.slice(-38),
      all = bars.concat(q?.candles || []);
    if (!all.length) return div("hint", "No candle history");
    const low = Math.min(...all.map((c) => +c.low)),
      high = Math.max(...all.map((c) => +c.high));
    const y = (p) => 170 - (160 * (p - low)) / (high - low || 1);
    const step = 600 / all.length;
    all.forEach((c, i) => {
      ctx.fillStyle =
        i >= bars.length
          ? "#ff91bc"
          : +c.close >= +c.open
            ? "#51d9ae"
            : "#eb637a";
      ctx.fillRect(step * (i + 0.5), y(c.high), 2, y(c.low) - y(c.high) || 1);
      ctx.fillRect(
        step * (i + 0.18),
        y(c.open),
        step * 0.65,
        y(c.close) - y(c.open) || 2,
      );
    });
    if (q)
      for (let x = 0; x < 600; x += 12)
        ctx.fillRect(x, y(q.after.priceQuote), 7, 2);
    return div(
      "mini",
      canvas,
      "Panel chart · quote price · 5m" + (q ? " · pink projection" : ""),
    );
  }
  const lists = new Map();
  async function start(address, resolved) {
    session?.abort();
    session = new AbortController();
    const { signal } = session;
    emit("project", null);
    if (demo) emit("snapshot", null);
    box.hidden = !address;
    if (!address) return;
    badge.textContent = "";
    const demoSymbol = demoTokens.find((token) => token.mint === address)?.symbol;
    main.replaceChildren(
      div("pad", "Resolving " + (demoSymbol || short(address)) + "…"),
    );
    let fixture;
    const send = (path, body) =>
      demo
        ? client.request(base, path, body)
        : chrome.runtime.sendMessage({ root: base, path, body });
    async function retryLive() {
      if (signal.aborted) return;
      const response = await send("resolve", { address }).catch(() => null);
      if (signal.aborted) return;
      if (response && !response.offline) start(address, response);
      else setTimeout(retryLive, 15000);
    }
    async function api(path, body) {
      if (signal.aborted) throw Error("Cancelled");
      if (fixture) return fixture(path, body);
      const res =
        path === "resolve" && resolved ? resolved : await send(path, body);
      if (signal.aborted) throw Error("Cancelled");
      if (path === "resolve" && res.offline) {
        fixture = globalThis.aftershockFixture(address);
        if (fixture) {
          badge.textContent = "Sample data";
          setTimeout(retryLive, 15000);
          return fixture(path, body);
        }
      }
      if (res.error) {
        const message = res.offline
          ? "Live data unavailable. Try again shortly."
          : /^API\b/.test(res.error)
            ? "Could not load data. Try again."
            : res.error;
        throw Object.assign(Error(message), { status: res.status });
      }
      return res.value;
    }
    try {
      const identity = await api("resolve", { address });
      const { mint, primaryPool } = identity;
      const input = { address, candleIntervalSeconds: 300, candleLimit: 180 };
      const { snapshot: s } = await api("live/load", input);
      if (signal.aborted) return;
      if (s.mint !== mint) throw Error("Token changed. Refresh analysis.");
      const symbol = s.symbol || identity.symbol || demoSymbol || short(mint);
      const pool = primaryPool.poolAddress;
      const quote =
        primaryPool.quoteSymbol ||
        (primaryPool.quoteMint === "So11111111111111111111111111111111111111112"
          ? "SOL"
          : "quote");
      const watchKey = (fixture ? "fixture:" : base) + mint;
      if (!lists.has(watchKey)) lists.set(watchKey, new Map());
      const watch = lists.get(watchKey);
      const link = el("a", "full", "Open full view  ↗");
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const safe = div(""),
        controls = div(""),
        toasts = div("toasts");
      toasts.setAttribute("aria-live", "polite");
      box.append(toasts);
      signal.addEventListener("abort", () => toasts.remove());
      const unit = div("hint"),
        impact = div(""),
        fallback = div(""),
        alerts = div("alerts"),
        list = div("list"),
        detail = div(""),
        summary = div(""),
        presets = div("presets");
      const info = div(
        "row",
        el("strong", "token", symbol),
        div("grow", short(mint)),
        el(
          "strong",
          "",
          s.marketCapUsd == null ? "Cap unknown" : "$" + fmt(s.marketCapUsd),
        ),
      );
      info.title = mint;
      const market = div(
        "hint",
        primaryPool.dex + " · " + short(pool) + " · " + s.quoteMethod,
      );
      market.title = pool;
      summary.append(
        info,
        market,
        div(
          "hint",
          (s.pool.price == null
            ? "Price unknown"
            : Number(s.pool.price).toPrecision(5)) +
            " " +
            quote +
            " · " +
            fmt(s.supply) +
            " supply",
        ),
        unit,
      );
      main.replaceChildren(
        div(
          "pad",
          summary,
          safe,
          div("title", "Simulate a sell"),
          controls,
          presets,
          impact,
          fallback,
        ),
        alerts,
        list,
        detail,
        link,
      );
      if (demo) emit("snapshot", { s, fixture: !!fixture, quote });
      let q,
        revision = 0,
        connected = false,
        detailId = 0,
        scores = [],
        holders = [],
        watchVersion = 0;
      let capabilities = {},
        excluded = new Map(),
        mode = "instant",
        chunks = 6,
        minutes = 5,
        share = 2500,
        last;
      function drawModes() {
        const modes = div("presets modes");
        const options = div("row options");
        function update() {
          drawModes();
          if (last?.[0] === "supply-share" && mode !== "instant") clear();
          else if (last) simulate(...last);
        }
        for (const [value, label] of [
          ["instant", "Instant"],
          ["twap", "TWAP"],
          ["partial", "Partial"],
        ]) {
          if (!capabilities.whatIfModes.includes(value)) continue;
          const b = btn(label, () => {
            mode = value;
            update();
          });
          b.setAttribute("aria-pressed", String(mode === value));
          modes.append(b);
        }
        function choice(label, values, current, change) {
          const select = el("select", "");
          for (const n of values)
            select.add(new Option(String(n), String(n), false, n === current));
          select.onchange = () => {
            change(+select.value);
            update();
          };
          options.append(el("label", "grow", label + " ", select));
        }
        if (mode === "twap") {
          choice(
            "Chunks",
            [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24],
            chunks,
            (n) => (chunks = n),
          );
          choice(
            "Minutes",
            [1, 2, 3, 5, 10, 15, 30, 45, 60],
            minutes,
            (n) => (minutes = n),
          );
        }
        if (mode === "partial")
          for (const n of [2500, 5000, 7500]) {
            const b = btn(
              n / 100 + "%",
              () => {
                share = n;
                update();
              },
              "grow",
            );
            b.setAttribute("aria-pressed", String(n === share));
            options.append(b);
          }
        controls.replaceChildren(modes, options);
        presets.lastElementChild.hidden = mode !== "instant";
        presets.classList.toggle("two", mode !== "instant");
      }
      async function loadSafe() {
        safe.className = "safe row";
        safe.textContent = "Safe Size · Loading…";
        try {
          const result = await api("safe-size", { address });
          if (result.mint !== mint || result.maxBuySol == null) throw Error();
          const scenario =
            result.limitingScenario === "now"
              ? "Now"
              : result.limitingScenario === "after-top-5-twap"
                ? "After top 5 TWAP"
                : "—";
          safe.replaceChildren(
            div(
              "grow",
              el("b", "", "Safe Size"),
              div(
                "hint",
                scenario +
                  " · " +
                  (result.maxExitSlippageBps ?? "—") +
                  " bps max exit slippage",
              ),
            ),
            el("strong", "", result.maxBuySol + " SOL"),
          );
        } catch (e) {
          if (e.status === 404) safe.hidden = true;
          else safe.textContent = "Safe Size · Unavailable";
        }
      }
      function chart() {
        fallback.replaceChildren(...(connected ? [] : [mini(s, q)]));
        emit("project", {
          ids: [mint, pool, address],
          before: +q?.before.priceQuote,
          after: +q?.after.priceQuote,
          candles: q?.candles || [],
          label:
            (fixture ? "Sample data · " : "") +
            "Aftershock " +
            (q?.percentMoveBps ?? 0) / 100 +
            "%",
        });
      }
      window.addEventListener(
        "as:status",
        (e) => {
          const status = JSON.parse(e.detail);
          unit.textContent = status.ready
            ? "Chart · " + status.unit + " · host close"
            : "Chart unavailable";
          if (connected !== status.ready) {
            connected = status.ready;
            fallback.replaceChildren(...(connected ? [] : [mini(s, q)]));
          }
        },
        { signal },
      );
      chart();
      function clear() {
        last = null;
        revision++;
        q = null;
        impact.replaceChildren();
        for (const b of presets.children) b.classList.remove("active");
        chart();
      }
      async function simulate(key, label, button) {
        if (signal.aborted) return;
        clear();
        last = [key, label, button];
        const ticket = revision;
        button?.classList.add("active");
        impact.replaceChildren(div("result", "Calculating " + label + "…"));
        try {
          const selection = button ? { preset: key } : { wallets: [key] };
          const result = await api("what-if", {
            address,
            poolAddress: pool,
            ...selection,
            ...(key === "supply-share"
              ? {
                  shareSoldBps: 500,
                  mode: capabilities.whatIfModes ? "instant" : undefined,
                }
              : capabilities.whatIfModes
                ? client.modeFields(mode, chunks, minutes, share)
                : { shareSoldBps: 10000 }),
            candleCount: 8,
          });
          if (signal.aborted || ticket !== revision) return;
          if (
            result.mint !== mint ||
            result.poolAddress !== pool ||
            !(+result.before.priceQuote > 0)
          )
            throw Error("Quote does not match this market");
          q = { ...result, candles: client.projection(result) };
          const summary =
            q.mode === "twap"
              ? (q.chunkCount ?? chunks) +
                " chunks / " +
                (q.durationMinutes ?? minutes) +
                "m"
              : q.mode === "partial"
                ? (q.partialShareBps ?? share) / 100 + "% of bag"
                : "Instant";
          impact.replaceChildren(
            div(
              "result",
              div(
                "row",
                el("b", "grow", label + " · " + summary),
                btn("Clear", clear, "clear"),
              ),
              div(
                "row",
                el("strong", "move", (q.percentMoveBps / 100).toFixed(2) + "%"),
                div("grow", fmt(q.quoteOut) + " " + q.quoteAsset + " out"),
              ),
              div(
                "hint",
                "Target " +
                  (+q.after.priceQuote).toPrecision(5) +
                  " " +
                  q.quoteAsset +
                  " · " +
                  q.quoteMethod,
              ),
            ),
          );
          const drop = client.chunkImpact(q);
          if (drop) impact.firstElementChild.append(div("hint", drop));
          chart();
        } catch (e) {
          if (ticket === revision)
            impact.replaceChildren(div("error", e.message));
        }
      }
      for (const [key, label] of [
        ["top-5-holders", "Top 5"],
        ["top-10-holders", "Top 10"],
        ["supply-share", "5% supply"],
      ]) {
        const b = btn(label, () => simulate(key, label, b));
        presets.append(b);
      }
      api("engine")
        .then((info) => {
          if (signal.aborted || info.engine?.contractVersion !== "1.2.0")
            return;
          capabilities = info.capabilities || {};
          if (capabilities.whatIfModes?.includes("instant")) {
            drawModes();
          }
          if (capabilities.safeSize) loadSafe();
          if (holders.length || excluded.size) render();
          if (watch.size) monitor();
        })
        .catch(() => {
          /* v6 controls remain available */
        });
      // The backend evaluates observations only since each rule was armed.
      function watchEditor(wallets) {
        const form = el("form", "row");
        const addressField = el("input", "grow");
        addressField.placeholder = "Wallet address";
        addressField.required = true;
        addressField.pattern = "[1-9A-HJ-NP-Za-km-z]{32,44}";
        addressField.setAttribute("aria-label", "Wallet address");
        const percent = el("input", "percent");
        percent.type = "number";
        percent.required = true;
        percent.min = "0.01";
        percent.max = "100";
        percent.step = "0.01";
        percent.value = "0.1";
        percent.setAttribute("aria-label", "Percent of supply");
        const save = btn("Save", null);
        form.append(addressField, percent, "%", save);
        form.onsubmit = (e) => {
          e.preventDefault();
          const w = addressField.value;
          if (watch.size >= 25 && !watch.has(w)) {
            addressField.setCustomValidity("Limit of 25 wallets");
            addressField.reportValidity();
            return;
          }
          watch.set(w, {
            since: Math.ceil(Date.now() / 1000),
            percent: +percent.value,
          });
          monitor();
          render();
        };
        addressField.oninput = () => addressField.setCustomValidity("");
        const editor = el(
          "details",
          "",
          el("summary", "clear", "Manage sale alerts"),
          div(
            "hint",
            "Alert when a wallet sells this share of supply in 60s. Select a wallet to edit.",
          ),
          form,
        );
        for (const w of wallets)
          editor.append(
            btn(
              short(w) + " · " + watch.get(w).percent + "%",
              () => {
                addressField.setCustomValidity("");
                addressField.value = w;
                percent.value = watch.get(w).percent;
              },
              "clear",
            ),
          );
        return editor;
      }
      let timeout, live;
      signal.addEventListener("abort", () => live?.abort());
      function streamSales(wallets) {
        live = new AbortController();
        const stop = live.signal;
        let cursor = "";
        const receive = ({ sell, cursor: next }) => {
          if (stop.aborted) return;
          if (next) cursor = next;
          if (!sell) return;
          const balance = holders.find((h) => h.owner === sell.wallet)?.amount;
          const toast = div(
            "toast",
            div(
              "row",
              el("b", "grow", short(sell.wallet) + " sold"),
              new Date(sell.timestampUnix * 1000).toLocaleTimeString(),
              btn("×", () => toast.remove(), "icon", "Dismiss"),
            ),
            client.sellText(sell, balance),
            div("hint", "Watch alert only — no auto-exit"),
          );
          toasts.prepend(toast);
          if (toasts.childElementCount > 3) toasts.lastElementChild.remove();
          setTimeout(() => toast.remove(), 12000);
        };
        if (demo) return client.watchSells(base, mint, wallets, receive, stop);
        function connect() {
          if (stop.aborted) return;
          const port = chrome.runtime.connect({ name: "sell-alerts" });
          const disconnect = () => port.disconnect();
          stop.addEventListener("abort", disconnect, { once: true });
          port.onMessage.addListener(receive);
          port.onDisconnect.addListener(() => {
            stop.removeEventListener("abort", disconnect);
            if (!stop.aborted) setTimeout(connect, 2000);
          });
          port.postMessage({ root: base, address: mint, wallets, cursor });
        }
        connect();
      }
      signal.addEventListener("abort", () => clearTimeout(timeout));
      function monitor() {
        live?.abort();
        toasts.replaceChildren();
        clearTimeout(timeout);
        const v = ++watchVersion,
          wallets = [...watch.keys()];
        link.href =
          base +
          "/?" +
          new URLSearchParams({ token: mint, watch: wallets.join(",") });
        alerts.replaceChildren(...(fixture ? [] : [watchEditor(wallets)]));
        if (!wallets.length) return;
        const line = div(
          "hint",
          fixture ? "Sample watch · alerts paused" : "Checking sales…",
        );
        line.setAttribute("role", "status");
        const chips = div(
          "chips",
          ...wallets.map((w) =>
            btn(
              short(w) + " · " + watch.get(w).percent + "% ×",
              () => toggle(w),
              "",
              "Remove alert",
            ),
          ),
        );
        alerts.append(chips, line);
        if (fixture) return;
        if (capabilities.sellAlertStream) streamSales(wallets);
        async function poll() {
          if (signal.aborted || v !== watchVersion) return;
          try {
            const data = await api("wallet-watch", {
              mint: address,
              wallets,
              followOnWindowSeconds: 30,
              tradeLimit: 50,
            });
            if (data.mint !== mint || data.freshness.tape.status !== "fresh")
              throw Error("Watch feed stale or unavailable");
            if (v !== watchVersion) return;
            const now = Math.floor(Date.now() / 1000);
            const trades = data.wallets.flatMap((r) =>
              r.trades
                .filter(
                  (t) =>
                    t.wallet === r.wallet &&
                    t.timestampUnix >=
                      Math.max(
                        now - 60,
                        watch.get(r.wallet)?.since ?? Infinity,
                      ) &&
                    t.timestampUnix <= now,
                )
                .map((t) => ({
                  id: t.id,
                  wallet: t.wallet,
                  side: t.side,
                  amountBase: t.tokenAmount,
                  tSeconds: t.timestampUnix - now + 60,
                })),
            );
            const rules = wallets.map((wallet) => ({
              id: wallet,
              action: "alert",
              condition: {
                type: "wallet-sells-supply-share",
                wallet,
                minPercent: watch.get(wallet).percent,
              },
            }));
            const { results } = await api("watch-rules", {
              rules,
              observations: { supply: s.supply, trades },
            });
            const fired = results.filter((r) => r.fired);
            line.className = fired.length ? "error" : "hint";
            line.textContent =
              fired.map((r) => r.alert).join(" ") ||
              "Monitoring sales · 60s window";
          } catch (e) {
            line.textContent = e.message;
          }
          if (v === watchVersion && !signal.aborted)
            timeout = setTimeout(poll, 10000);
        }
        poll();
      }
      function toggle(w) {
        if (watch.has(w)) watch.delete(w);
        else if (watch.size < 25)
          watch.set(w, { since: Math.ceil(Date.now() / 1000), percent: 0.1 });
        else return;
        monitor();
        render();
      }
      monitor();
      function band(score) {
        return score == null
          ? "Unknown"
          : score >= 80
            ? "Safe"
            : score >= 40
              ? "Mixed"
              : "Concerning";
      }
      function render() {
        list.replaceChildren(
          div(
            "pad",
            div(
              "row",
              el("b", "grow", "Top holders"),
              div("hint", "Click or drag to chart"),
            ),
            div(
              "grid labels",
              "Wallet",
              el("span", "", "Supply"),
              el("span", "", "Confidence"),
              el("span", "", "Alert"),
            ),
          ),
        );
        const rows = div("rows");
        for (const h of holders) {
          const w = h.owner,
            score = scores.find((r) => r.wallet === w)?.score;
          const sell = () => simulate(w, short(w));
          const wallet = btn(short(w), sell, "wallet", w + " · Simulate sell");
          const confidence = scores.find((r) => r.wallet === w);
          const label = h.label || confidence?.label;
          if (label) wallet.append(el("small", "hint", label));
          drag(wallet, sell);
          const star = btn(
            watch.has(w) ? "★" : "☆",
            () => toggle(w),
            "star",
            watch.has(w) ? "Remove alert" : "Watch sales ≥ 0.1% in 60s",
          );
          star.disabled = !watch.has(w) && watch.size >= 25;
          const row = div(
            "grid",
            wallet,
            el("span", "", (h.supplyShareBps / 100).toFixed(2) + "%"),
            btn(
              (score ?? "Unknown") + " ›",
              () => inspect(w),
              "score " + band(score),
              band(score) + " · Reasons, trades and SOL flow",
            ),
            star,
          );
          const pnl =
            h.unrealizedPnlMultiple ?? confidence?.unrealizedPnlMultiple;
          const likelihood = h.sellLikelihood ?? confidence?.sellLikelihood;
          if (
            capabilities.sellLikelihood &&
            (pnl != null || likelihood != null)
          ) {
            const metrics = div(
              "row metrics hint",
              "Est. PnL " + (pnl == null ? "—" : pnl.toFixed(2) + "×"),
            );
            if (likelihood != null) {
              const pill = el(
                "span",
                "risk " +
                  (likelihood >= 70
                    ? "Concerning"
                    : likelihood >= 40
                      ? "Mixed"
                      : "Safe"),
                "Sell " + likelihood + "/100",
              );
              pill.title = [
                "Sell likelihood",
                ...(h.sellLikelihoodReasons?.length
                  ? h.sellLikelihoodReasons
                  : confidence?.sellLikelihoodReasons || []),
              ].join(" · ");
              pill.tabIndex = 0;
              metrics.append(pill);
            }
            row.append(metrics);
          }
          rows.append(row);
        }
        list.append(rows);
        if (capabilities.nonSellerExclusions && excluded.size) {
          const group = el(
            "details",
            "excluded",
            el("summary", "", "Excluded (" + excluded.size + ")"),
          );
          for (const [w, reason] of excluded) {
            const row = div("hop", short(w), reason);
            row.title = w;
            group.append(row);
          }
          list.append(group);
        }
        if (!holders.length)
          list.append(div("pad", "No sellable holders available"));
      }
      let selected;
      async function inspect(w) {
        selected = w;
        const id = ++detailId;
        list.hidden = true;
        const back = btn(
          "‹ Holders",
          () => {
            selected = null;
            detailId++;
            list.hidden = false;
            detail.replaceChildren();
          },
          "clear",
        );
        const score = scores.find((r) => r.wallet === w);
        const body = div("hint", "Reading wallet…");
        const reasons = el(
          "details",
          "",
          el(
            "summary",
            band(score?.score),
            "Confidence · " + (score?.score ?? "Unknown") + " / 100",
          ),
        );
        reasons.open = true;
        for (const f of score?.factors || [])
          reasons.append(
            div("factor", el("b", "", String(f.points ?? "?")), f.detail),
          );
        if (!score) reasons.append("Confidence unavailable");
        const name = el("strong", "grow", short(w));
        name.title = w;
        detail.replaceChildren(
          div(
            "pad",
            div(
              "row",
              back,
              name,
              btn("Simulate", () => simulate(w, short(w))),
            ),
            reasons,
            body,
          ),
        );
        try {
          const result = await api("wallet-analytics", {
            address,
            wallets: [w],
            tradeLimit: 20,
            largeSellSol: "1",
            hopLimit: 2,
          });
          if (id !== detailId) return;
          const row = result.wallets.find((r) => r.wallet === w);
          if (!row) throw Error("Wallet data unavailable");
          body.replaceChildren(div("title", "Where the SOL went"));
          if (!row.solFlows.length) body.append("No traced transfers");
          for (const flow of row.solFlows) {
            body.append(div("hint", "Trace · " + flow.traceStatus));
            for (const h of flow.hops) {
              const hop = div(
                "hop",
                short(h.from) + " → " + short(h.to),
                el("b", "", h.solAmount + " SOL"),
              );
              hop.title = h.from + " → " + h.to;
              body.append(hop);
            }
            if (flow.linkedWalletBoughtBack)
              body.append("A linked wallet bought back.");
            if (flow.recipientBoughtBack)
              body.append("The recipient bought back.");
          }
          body.append(div("title", "Recent trades"));
          if (!row.trades.length) body.append("No observed trades");
          for (const t of row.trades)
            body.append(
              div(
                "trade",
                el(
                  "b",
                  t.side === "sell" ? "Concerning" : "Safe",
                  new Date(t.timestampUnix * 1000).toLocaleString(),
                ),
                div("", t.explanation),
              ),
            );
        } catch (e) {
          body.textContent = e.message;
        }
      }
      async function populate(snapshot) {
        excluded = client.exclusions(snapshot);
        holders = snapshot.holders
          .map((h) => ({ ...h, owner: h.owner || h.wallet }))
          .filter((h) => h.owner && !excluded.has(h.owner))
          .filter((h) => !h.isPoolInventory && +h.amount > 0)
          .sort((a, b) => b.supplyShareBps - a.supplyShareBps)
          .slice(0, 25);
        render();
        if (!holders.length) return;
        try {
          scores = (
            await api("wallet-confidence", {
              address,
              wallets: holders.map((h) => h.owner),
            })
          ).wallets;
          for (const score of scores)
            if (
              score.excludedFromSellImpact ||
              score.scoreStatus === "excluded"
            ) {
              excluded.set(
                score.wallet,
                score.label || score.exclusionKind || "Excluded",
              );
            }
          holders = holders.filter((h) => !excluded.has(h.owner));
          if (last && excluded.has(last[0])) clear();
          render();
          if (selected && !excluded.has(selected)) inspect(selected);
          else if (selected) {
            detailId++;
            detail.replaceChildren();
            list.hidden = false;
          }
        } catch (e) {
          list.append(div("error", e.message));
        }
      }
      if (
        s.holders.length &&
        (fixture || s.holders.some((h) => "sellLikelihood" in h))
      )
        populate(s);
      else {
        list.append(div("pad", "Loading holders…"));
        try {
          const enriched = await api("live/enrich", input);
          if (enriched.snapshot.mint !== mint)
            throw Error("Holder data does not match this market");
          await populate({
            ...s,
            ...enriched.snapshot,
            holders: enriched.snapshot.holders.length
              ? enriched.snapshot.holders
              : s.holders,
          });
        } catch (e) {
          if (s.holders.length) populate(s);
          else list.replaceChildren(div("error", e.message));
        }
      }
    } catch (e) {
      if (signal.aborted) return;
      if (demo) emit("load-error", address);
      main.replaceChildren(
        div("error", e.message),
        btn("Retry", () => start(address)),
      );
    }
  }
  function openPanel(event) {
    if (
      event.code !== "KeyA" || !event.altKey || !event.shiftKey ||
      event.ctrlKey || event.metaKey || event.repeat || event.defaultPrevented ||
      event.target.closest?.("input, textarea, select, [contenteditable]")
    ) return;
    sync();
    if (box.hidden || !host.isConnected) return;
    event.preventDefault();
    setCollapsed(false);
    fit();
  }
  function sync() {
    if (!host.isConnected) {
      window.removeEventListener("keydown", openPanel);
      clearInterval(timer);
      session?.abort();
      observer.disconnect();
      routeObserver?.disconnect();
      window.navigation?.removeEventListener("currententrychange", sync);
      window.removeEventListener("popstate", sync);
      if (demo) window.removeEventListener("as:token", sync);
      window.removeEventListener("resize", fit);
      emit("project", null);
      return;
    }
    const address = demo
      ? new URL(location.href).searchParams.get("token")
      : client.detect(location.href);
    if (current !== address) {
      current = address;
      start(address);
    }
  }
  let timer, routeObserver;
  function init() {
    if (demo) window.addEventListener("as:token", sync);
    else window.addEventListener("keydown", openPanel);
    if (pump) {
      // Chrome fires currententrychange for pushState and replaceState across worlds.
      window.navigation?.addEventListener("currententrychange", sync);
      window.addEventListener("popstate", sync);
      let lastUrl = location.href;
      routeObserver = new MutationObserver(() => {
        if (lastUrl === location.href) return;
        lastUrl = location.href;
        sync();
      });
      routeObserver.observe(document.body, { childList: true, subtree: true });
    }
    sync();
    timer = setInterval(sync, 450);
  }
  if (demo) init();
  else {
    chrome.storage.local.get({ base }).then((settings) => {
      base = settings.base;
      init();
    });
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.base) {
        base = changes.base.newValue || client.base;
        start(current);
      }
    });
  }
})();
