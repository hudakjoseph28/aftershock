(() => {
  if (window.aftershockBridge) return;
  window.aftershockBridge = true;
  let request,
    active,
    timer,
    busy = false;
  const send = (type, data) =>
    window.dispatchEvent(
      new CustomEvent("as:" + type, { detail: JSON.stringify(data) }),
    );
  const safe = (fn) => {
    try {
      return fn();
    } catch {
      return null;
    }
  };
  function discover(win = window, container = null, out = []) {
    for (const frame of win.document.querySelectorAll("iframe")) {
      safe(() => {
        const rect = frame.getBoundingClientRect();
        if (
          rect.width < 140 ||
          rect.height < 90 ||
          rect.bottom <= 0 ||
          rect.right <= 0 ||
          rect.left >= win.innerWidth ||
          rect.top >= win.innerHeight ||
          !frame.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          })
        )
          return;
        discover(frame.contentWindow, container || frame, out);
      });
    }
    for (const widget of [
      win.tradingViewApi,
      win.tvWidget,
      win.tradingViewWidget,
    ]) {
      const chart = safe(
        () => widget?.activeChart?.() ?? widget?.chart?.() ?? widget,
      );
      if (
        !chart?.createMultipointShape ||
        !chart.exportData ||
        !chart.removeEntity
      )
        continue;
      const element =
        container ||
        safe(() => widget.container?.()) ||
        win.document.querySelector("[data-aftershock-chart], .chart-container");
      if (
        !element?.isConnected ||
        !element.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        })
      )
        continue;
      const box = element.getBoundingClientRect();
      if (box.width < 140 || box.height < 90) continue;
      const symbol = String(safe(() => chart.symbol()) || "");
      const ids = symbol.match(/[1-9A-Za-z]{32,44}/g) || [];
      const match = ids.some((id) => request.ids.includes(id));
      if (ids.length && !match) continue;
      out.push({ chart, element, symbol, match, area: box.width * box.height });
    }
    return out;
  }
  function clear() {
    if (active) for (const remove of active.cleanup) safe(remove);
    active = null;
  }
  const options = {
    lock: true,
    disableSave: true,
    disableSelection: true,
    disableUndo: true,
    showInObjectsTree: false,
  };
  async function draw(state, data, last, step) {
    const { chart } = state;
    const keep = async (promise) => {
      const id = await promise;
      if (id == null) throw Error();
      const remove = () => chart.removeEntity(id);
      if (state !== active) {
        safe(remove);
        throw Error();
      }
      state.cleanup.push(remove);
      state.ids.push(id);
    };
    // Calibrate to this chart's closing value, including its own cap supply convention.
    // Hold the original target across new bars on the same axis.
    const axis = state.symbol;
    const previous = data.calibration;
    if (
      !previous ||
      previous.axis !== axis ||
      Math.abs(last.close / previous.close - 1) > 0.9
    ) {
      data.calibration = { axis, close: last.close };
    }
    const scale = data.calibration.close / data.before;
    const target = data.after * scale;
    const color = "#ff708c";
    const point = (time, value) => ({ time, price: value * scale });
    const multi = (shape, points, overrides) =>
      keep(
        chart.createMultipointShape(points, { ...options, shape, overrides }),
      );
    for (const [i, c] of data.candles.entries()) {
      const t = last.time + (i + 1) * step;
      await multi("trend_line", [point(t, c.high), point(t, c.low)], {
        linecolor: color,
        linewidth: 1,
        extendLeft: false,
        extendRight: false,
      });
      await multi("trend_line", [point(t, c.open), point(t, c.close)], {
        linecolor: color,
        linewidth: 5,
        transparency: 30,
      });
    }
    // Use only non-interactive drawings even on Trading Platform. Broker
    // lines cannot guarantee disableSave and may expose order controls.
    const style = {
      ...options,
      shape: "horizontal_line",
      text: data.label,
      overrides: {
        linecolor: color,
        linestyle: 2,
        showLabel: true,
        textcolor: color,
      },
    };
    try {
      await keep(chart.createShape({ time: last.time, price: target }, style));
    } catch {
      if (active !== state) throw Error();
      await keep(
        chart.createMultipointShape(
          [
            { time: last.time, price: target },
            { time: last.time + step, price: target },
          ],
          {
            ...style,
            shape: "trend_line",
            overrides: { ...style.overrides, extendRight: true },
          },
        ),
      );
    }
  }
  function interval(res) {
    const [, n, suffix] = String(res).match(/^(\d*)([SDWH]?)$/i) || [];
    return (
      (+n || 1) *
      { S: 1, D: 86400, W: 604800, H: 3600, "": 60 }[suffix?.toUpperCase()]
    );
  }
  async function update() {
    if (busy || !request) return;
    busy = true;
    const data = request;
    try {
      const candidates = discover().sort(
        (a, b) => Number(b.match) - Number(a.match) || b.area - a.area,
      );
      const found = candidates[0];
      if (
        !found ||
        (!found.match && candidates.some((c) => c.chart !== found.chart))
      )
        throw Error();
      const { chart, symbol, element } = found;
      const resolution = chart.resolution(),
        step = interval(resolution);
      const exported = await chart.exportData({
        includeTime: true,
        includeSeries: true,
        includeStudies: false,
        from: Math.floor(Date.now() / 1000) - step * 100,
      });
      if (data !== request) return;
      const row = exported.data.at(-1);
      const index = exported.schema?.findIndex((s) =>
        /close$/i.test(s.plotTitle || s.title || s.name),
      );
      const last = { time: +row[0], close: +row[index > 0 ? index : 4] };
      if (last.time > 1e12) last.time /= 1000;
      if (
        ![step, last.time, last.close].every((x) => Number.isFinite(x) && x > 0)
      )
        throw Error();
      const key = [symbol, resolution, last.time].join("|");
      if (
        active?.chart === chart &&
        active.element === element &&
        active.key === key &&
        Math.abs(last.close / active.close - 1) < 0.1 &&
        (!chart.getAllShapes ||
          !active.ids.length ||
          safe(() => {
            const ids = new Set(chart.getAllShapes().map((shape) => shape.id));
            return active.ids.every((id) => ids.has(id));
          }) !== false)
      )
        return;
      clear();
      const state = (active = {
        chart,
        element,
        symbol,
        key,
        close: last.close,
        cleanup: [],
        ids: [],
      });
      const cap = /mcap|market.?cap|fdv/i.test(symbol);
      const currency =
        symbol.match(/\b(USD[CT]?|SOL)\b/i)?.[0] || "chart units";
      if (data.candles.length) await draw(state, data, last, step);
      if (active === state)
        send("status", {
          unit: (cap ? "MCap" : "Price") + " · " + currency,
          ready: true,
        });
    } catch {
      if (data === request) {
        clear();
        send("status", { ready: false });
      }
    } finally {
      busy = false;
    }
  }
  window.addEventListener("as:project", (e) => {
    clearInterval(timer);
    clear();
    request = null;
    const data = JSON.parse(e.detail);
    if (!data || !Array.isArray(data.candles) || data.candles.length > 24)
      return;
    request = data;
    update();
    timer = setInterval(update, 1500);
  });
  window.addEventListener("as:hit", (e) => {
    const { x, y } = JSON.parse(e.detail);
    const element = active?.element;
    if (
      element?.isConnected &&
      element.contains(document.elementFromPoint(x, y))
    )
      send("drop", true);
  });
})();
