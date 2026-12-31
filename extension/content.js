(() => {
  const script = document.currentScript,
    demo = script?.dataset.aftershock === "demo";
  if (demo && !script.isConnected) return;
  const client = globalThis.aftershockClient;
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
        main.hidden = !main.hidden;
        collapse.textContent = main.hidden ? "+" : "−";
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
    btn("↻", () => start(current), "icon", "Refresh analysis"),
    collapse,
  );
  const box = el("section", demo ? "demo" : "", bar, main);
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
    main.replaceChildren(div("pad", "Resolving " + short(address) + "…"));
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
          badge.textContent = "Demo fixture";
          setTimeout(retryLive, 15000);
          return fixture(path, body);
        }
      }
      if (res.error) throw Error(res.error);
      return res.value;
    }
    try {
      const identity = await api("resolve", { address });
      const { mint, primaryPool } = identity;
      const input = { address, candleIntervalSeconds: 300, candleLimit: 180 };
      const { snapshot: s } = await api("live/load", input);
      if (signal.aborted) return;
      if (s.mint !== mint) throw Error("Token changed. Refresh analysis.");
      const symbol = s.symbol || identity.symbol || short(mint);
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
          div("title", "Simulate a sell"),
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
      function chart() {
        fallback.replaceChildren(...(connected ? [] : [mini(s, q)]));
        emit("project", {
          ids: [mint, pool, address],
          before: +q?.before.priceQuote,
          after: +q?.after.priceQuote,
          candles: q?.candles || [],
          label:
            (fixture ? "Demo fixture · " : "") +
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
            : "Chart API unavailable";
          if (connected !== status.ready) {
            connected = status.ready;
            fallback.replaceChildren(...(connected ? [] : [mini(s, q)]));
          }
        },
        { signal },
      );
      chart();
      function clear() {
        revision++;
        q = null;
        impact.replaceChildren();
        for (const b of presets.children) b.classList.remove("active");
        chart();
      }
      async function simulate(key, label, button) {
        if (signal.aborted) return;
        clear();
        const ticket = revision;
        button?.classList.add("active");
        impact.replaceChildren(div("result", "Calculating " + label + "…"));
        try {
          const selection = button ? { preset: key } : { wallets: [key] };
          const result = await api("what-if", {
            address,
            poolAddress: pool,
            ...selection,
            shareSoldBps: key === "supply-share" ? 500 : 10000,
            candleCount: 8,
          });
          if (signal.aborted || ticket !== revision) return;
          if (
            result.mint !== mint ||
            result.poolAddress !== pool ||
            !(+result.before.priceQuote > 0)
          )
            throw Error("Quote does not match this market");
          q = result;
          impact.replaceChildren(
            div(
              "result",
              div("row", el("b", "grow", label), btn("Clear", clear, "clear")),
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
      let timeout;
      signal.addEventListener("abort", () => clearTimeout(timeout));
      function monitor() {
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
          drag(wallet, sell);
          const star = btn(
            watch.has(w) ? "★" : "☆",
            () => toggle(w),
            "star",
            watch.has(w) ? "Remove alert" : "Watch sales ≥ 0.1% in 60s",
          );
          star.disabled = !watch.has(w) && watch.size >= 25;
          rows.append(
            div(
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
            ),
          );
        }
        list.append(rows);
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
      async function populate(rows) {
        holders = rows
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
          render();
          if (selected) inspect(selected);
        } catch (e) {
          list.append(div("error", e.message));
        }
      }
      if (s.holders.length) populate(s.holders);
      else {
        list.append(div("pad", "Loading holders…"));
        try {
          const enriched = await api("live/enrich", input);
          await populate(enriched.snapshot.holders);
        } catch (e) {
          list.replaceChildren(div("error", e.message));
        }
      }
    } catch (e) {
      if (!signal.aborted)
        main.replaceChildren(
          div("error", e.message),
          btn("Retry", () => start(address)),
        );
    }
  }
  function sync() {
    if (!host.isConnected) {
      clearInterval(timer);
      session?.abort();
      observer.disconnect();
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
  let timer;
  function init() {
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
