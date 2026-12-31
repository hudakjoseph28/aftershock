(() => {
  const demo = document.currentScript?.dataset.aftershock === "demo";
  const root = demo ? location.origin : "http://127.0.0.1:5321";
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "closed" });
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = demo
    ? "/overlay-demo/assets/panel.css"
    : chrome.runtime.getURL("panel.css");
  const box = document.createElement("section");
  const bar = document.createElement("header");
  const button = document.createElement("button");
  const frame = document.createElement("iframe");
  frame.title = "Aftershock wallet analysis";
  frame.referrerPolicy = "no-referrer";
  bar.textContent = "⠿   Aftershock";
  bar.append(button);
  box.append(bar, frame);
  shadow.append(css, box);
  if (demo && !document.currentScript.isConnected) return;
  (demo ? document.currentScript.parentElement : document.body).append(host);
  function collapse(value) {
    frame.hidden = value;
    button.textContent = value ? "+" : "−";
    button.title = value ? "Expand" : "Collapse";
    box.classList.toggle("small", value);
  }
  collapse(false);
  button.onclick = () => {
    collapse(!frame.hidden);
    position(box.offsetLeft, box.offsetTop);
  };
  function position(x, y) {
    box.style.left =
      Math.max(0, Math.min(innerWidth - box.offsetWidth, x)) + "px";
    box.style.top =
      Math.max(0, Math.min(innerHeight - box.offsetHeight, y)) + "px";
  }
  bar.onpointerdown = (e) => {
    if (e.target === button || e.button !== 0) return;
    bar.setPointerCapture(e.pointerId);
    const dx = e.clientX - box.offsetLeft,
      dy = e.clientY - box.offsetTop;
    bar.onpointermove = (m) => position(m.clientX - dx, m.clientY - dy);
  };
  bar.onlostpointercapture = () => (bar.onpointermove = null);
  const resize = () => position(box.offsetLeft, box.offsetTop);
  window.addEventListener("resize", resize);
  const valid = (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a || "");
  function detect() {
    const url = new URL(location.href);
    for (const name of ["mint", "token", "ca", "address"]) {
      const a = url.searchParams.get(name);
      if (valid(a)) return a;
    }
    if (
      location.hostname.endsWith("fomo.family") &&
      url.pathname.startsWith("/prices/")
    )
      return "";
    if (
      !/\/(solana|meme|token|coin|trade|pair)\//i.test(url.pathname) &&
      !url.pathname.split("/").some(valid)
    )
      return "";
    const routeAddress = url.pathname.split("/").reverse().find(valid);
    if (routeAddress) return routeAddress;
    const candidates = new Set();
    for (const el of document.querySelectorAll(
      "[data-token-mint],[data-mint-address],a[href*='solscan.io/token/']",
    )) {
      const a =
        el.dataset.tokenMint ||
        el.dataset.mintAddress ||
        el.pathname?.split("/").pop();
      if (valid(a) && a !== "So11111111111111111111111111111111111111112")
        candidates.add(a);
    }
    return candidates.size === 1 ? [...candidates][0] : "";
  }
  let current;
  function sync() {
    if (!host.isConnected) {
      clearInterval(timer);
      window.removeEventListener("resize", resize);
      return;
    }
    const address = detect();
    if (current === address) return;
    current = address;
    frame.src =
      root +
      "/panel?token=" +
      encodeURIComponent(address) +
      (demo ? "&demo=1" : "");
  }
  const timer = setInterval(sync, 1000);
  sync();
})();
