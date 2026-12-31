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
  const prices = [
    292, 284, 293, 273, 253, 264, 259, 241, 229, 237, 217, 197, 206, 192, 198,
    214, 207, 225, 216, 201, 186, 194, 168, 148, 156, 142, 124, 138, 129, 110,
    89, 104, 95, 111, 125, 118, 135, 122, 99, 105, 81, 57, 70, 62, 78, 94, 83,
    67, 74, 57, 40,
  ];
  return (
    <div className="preview" aria-hidden="true">
      <svg viewBox="0 0 550 360" width="100%">
        {prices.slice(1).map((end, i) => {
          const start = prices[i],
            x = 10 + i * 11;
          return (
            <g key={i} stroke={end < start ? "#46d2a8" : "#fa687f"}>
              <path
                d={`M${x} ${Math.min(start, end) - 4 - ((i * 7) % 13)} V${Math.max(start, end) + 5 + ((i * 5) % 11)}`}
              />
              <path strokeWidth="7" d={`M${x} ${start} V${end}`} />
              <path
                opacity=".17"
                strokeWidth="7"
                d={`M${x} 360 v-${Math.abs(end - start) * 2 + ((i * 9) % 20)}`}
              />
            </g>
          );
        })}
      </svg>
      <div className="example">
        <div className="row">
          <Brand />
          <RotateCw size={14} />
          <Minus size={15} />
        </div>
        <div className="between">
          <b>SAN</b>
          <small>Sample data</small>
        </div>
        Simulate a sell
        <div className="presets">
          <span>Top 5</span>
          <span>Top 10</span>
          <span>5% supply</span>
        </div>
        <div className="between">
          Market cap impact <b>−28.4%</b>
        </div>
        <small>$1.25M → $895K</small>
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
