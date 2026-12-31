globalThis.aftershockClient = (() => {
  const base = "http://127.0.0.1:5321";
  function detect(url) {
    const { hostname, pathname, searchParams } = new URL(url);
    const on = (domain) =>
      hostname === domain || hostname.endsWith("." + domain);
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
        method: "POST",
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
        offline: res.status === 404,
      };
    return { value: data.value };
  }
  return { base, detect, request };
})();
