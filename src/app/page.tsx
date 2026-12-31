"use client";
import { useState, useEffect } from "react";
import { ArrowUpRight, Download, Minus, RotateCw } from "lucide-react";
import { BRAND_NAME, MARK } from "@/lib/brand";
import { valid } from "@/lib/analysis";
import { Token } from "@/components/Trader";

function Brand() {
  return (
    <span className="brand">
      <span dangerouslySetInnerHTML={{ __html: MARK }} />
      {BRAND_NAME}
    </span>
  );
}

const steps = [
  ["Download the ZIP", <>Use the Download Chrome Extension button above.</>],
  [
    "Unzip the file",
    <>Extract the ZIP and keep the folder on your computer.</>,
  ],
  [
    "Open Chrome extensions",
    <>
      Paste <code>chrome://extensions</code> into Chrome’s address bar and press
      Enter.
    </>,
  ],
  [
    "Enable Developer mode",
    <>
      Turn on <strong>Developer mode</strong> in the top right.
    </>,
  ],
  [
    "Load Aftershock",
    <>
      Click <strong>Load unpacked</strong> and select the folder you unzipped.
    </>,
  ],
  [
    "Open a coin",
    <>
      On Axiom, GMGN, Dexscreener, fomo or pump.fun, press{" "}
      <strong>Alt + Shift + A</strong> (Option on Mac) or reload the tab to open
      the floating panel.
    </>,
  ],
] as const;

function Preview() {
  // Max, Dec 31 2026, 12:27 PM ET. The eight projected candles from
  // /v1/what-if (top-5-holders, 10000 bps) are contiguous with no wicks.
  const prices = [
    0.00005684,
    0.000049920338362984,
    0.000043000676725969,
    0.000036081015088953,
    0.000029161353451938,
    0.000022241691814923,
    0.000015322030177907,
    0.000008402368540892,
    0.000001482706903876,
  ];
  const y = (price: number) => 340 - (price / prices[0]) * 320;
  return (
    <div className="preview">
      <svg aria-hidden="true" viewBox="0 0 550 360" width="100%">
        {prices.slice(1).map((end, i) => (
          <path
            key={i}
            stroke="#fa687f"
            strokeWidth="40"
            d={`M${51 + i * 64} ${y(prices[i])} V${y(end)}`}
          />
        ))}
      </svg>
      <div className="example">
        <div className="row">
          <Brand />
          <RotateCw size={14} />
          <Minus size={15} />
        </div>
        <div className="between">
          <b>Max</b>
          <small>Captured Dec 31, 12:27 PM ET</small>
        </div>
        Simulate a sell
        <div className="presets">
          <span>Top 5 holders sell</span>
        </div>
        <div className="between">
          Market cap impact <b>−97.39%</b>
        </div>
        <small>$3.31M → $86.2K</small>
      </div>
    </div>
  );
}

export default function Page() {
  const [address, set] = useState(""),
    [watch, restore] = useState<string[]>([]),
    [error, fail] = useState("");
  function load(ca: string, keys: string[] = []) {
    if (!valid(ca)) return fail("Paste a valid Solana mint or pool address.");
    set(ca);
    restore(keys);
    fail("");
    window.history.replaceState(
      null,
      "",
      "/?" + new URLSearchParams({ token: ca, watch: keys.join(",") }),
    );
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search),
      token = params.get("token");
    if (token) load(token, params.get("watch")?.split(","));
    else if (location.hash.startsWith("#scenario="))
      try {
        const saved = JSON.parse(decodeURIComponent(location.hash.slice(10)));
        if (saved.page === "live" && typeof saved.address === "string")
          load(
            saved.address,
            Array.isArray(saved.wallets)
              ? saved.wallets.filter((w: unknown) => typeof w === "string")
              : [],
          );
      } catch {
        fail("Could not read this scenario link.");
      }
  }, []);
  function home() {
    set("");
    fail("");
    window.history.replaceState(null, "", "/");
  }
  return (
    <div className={address ? "wrap" : "landing"}>
      <header>
        <button className="brand" onClick={home}>
          <Brand />
        </button>
        {!address && <a href="#install">Installation</a>}
      </header>
      <main id="main">
        {address ? (
          <Token key={address} address={address} initial={watch} back={home} />
        ) : (
          <>
            <div className="hero">
              <div>
                <h1>
                  What if the
                  <br />
                  top holders sell?
                </h1>
                <p>
                  See how a large sale could move a Solana coin’s market cap,
                  right on your chart. Aftershock is read-only and needs no
                  wallet connection.
                </p>
                <a
                  className="download"
                  href="/downloads/aftershock-extension.zip"
                  download
                >
                  <Download size={19} />
                  Download Chrome Extension
                </a>
                <a href="/panel">
                  Try it in the browser <ArrowUpRight size={16} />
                </a>
                {error && <p role="alert">{error}</p>}
              </div>
              <Preview />
            </div>
            <section id="install">
              <h2>Install Aftershock in Chrome</h2>
              <ol>
                {steps.map(([title, body]) => (
                  <li key={title}>
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
