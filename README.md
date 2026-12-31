<p align="center">
  <img src="docs/screenshots/landing-extension-download.png" alt="Aftershock landing page with the Download Chrome Extension button and a real Max top-5 sell capture" width="100%">
</p>

<h1 align="center">Aftershock</h1>

<p align="center"><strong>Make an unpredictable market a bit more predictable. See wallet traffic before it happens.</strong></p>

<p align="center">
  <img src="https://img.shields.io/badge/Solana-mainnet%20reads-9945FF?logo=solana&logoColor=white" alt="Solana mainnet reads">
  <img src="https://img.shields.io/badge/Chrome-MV3%20extension-4285F4?logo=googlechrome&logoColor=white" alt="Chrome MV3 extension">
  <img src="https://img.shields.io/badge/read--only-no%20wallet%2C%20no%20trading-2ea44f" alt="Read-only">
</p>

<p align="center">
  <a href="https://aftershock-solana.vercel.app"><b>Live demo</b></a> ·
  <a href="https://aftershock-solana.vercel.app/downloads/aftershock-extension.zip"><b>Download Chrome extension</b></a> ·
  <a href="#install-the-extension"><b>Install guide</b></a> ·
  <a href="#stress-test"><b>Stress test</b></a>
</p>

**Live demo: [https://aftershock-solana.vercel.app](https://aftershock-solana.vercel.app)**

Aftershock is a read-only Solana memecoin risk tool. The main product is a Chrome extension that floats a glass panel over the trading terminals you already use (Axiom, GMGN, Dexscreener, fomo, pump.fun). The website adds the download, the install guide, and a browser version of the same analysis. Open any Solana coin and Aftershock shows what happens to the chart if the top holders, one wallet, or a share of supply sells, drawn as projected candles on the real chart.

**Built for Meteora #Shipmas, a 24-hour build by Joey Hudak ([@joey_huudak](https://x.com/joey_huudak)).**

## Install the extension

This is the main way to use Aftershock.

1. **Download the ZIP** from [the live site](https://aftershock-solana.vercel.app/downloads/aftershock-extension.zip), or build it from this repo with `npm run build:extension` (writes `public/downloads/aftershock-extension.zip`).
2. **Unzip the file** and keep the folder on your computer.
3. **Open Chrome extensions**: paste `chrome://extensions` into the address bar and press Enter.
4. **Enable Developer mode** with the toggle in the top right.
5. **Click Load unpacked** and select the unzipped folder (the one that contains `manifest.json`). From a repo checkout you can also select `extension/` directly.
6. **Open a coin** on Axiom, GMGN, Dexscreener, fomo or pump.fun, then press **Alt + Shift + A** (Option + Shift + A on Mac) or reload the tab to open the floating panel.

The extension talks to the hosted API at `https://aftershock-solana.vercel.app` by default, so nothing else needs to run.

<p align="center"><img src="docs/screenshots/install-guide.png" alt="Six install steps on the Aftershock landing page" width="90%"></p>

### Try it in the browser

No install needed: open the live site and choose **Try it in the browser**, or go to `/panel`. Paste a Solana mint or pair address to load the same analysis.

### Analyze a coin

1. Open a coin on a supported terminal, or paste its mint or pair into the web panel.
2. Click **Top 5**, **Top 10** or **5% supply**, or click or drag a holder onto the chart, to draw the projected sell.
3. Switch between **Instant**, **TWAP** and **Partial** to see how the exit path changes the drop.
4. Check the holder list: pools, vaults, burns, exchange wallets and locks are labeled and excluded from the sell.
5. Click a wallet's confidence score to see the reasons, its trades and its SOL flow.
6. Watch wallets to get sell alerts. Alerts never trade for you.
7. Drag the panel by its header to move it anywhere on the screen.

## The problem

Memecoin traders get rugged by top-holder and insider dumps they can't see coming. The chart looks healthy until a few wallets sell, and by the time the candles print, the exit is gone. Holder lists show who owns what, but not what those bags would do to the price, which of those wallets are pools or burn addresses that will never sell, or which ones have a reason to sell soon.

## What it solves

Aftershock tries to make an unpredictable market a bit more predictable by showing wallet traffic before it happens:

- **What-if sells on the real chart.** Pick the top 5 or top 10 holders, drag one wallet onto the chart, or choose a share of supply. The projected sell is drawn as candles after the live chart, with the price move and SOL out.
- **Realistic sell scenarios.** Instant dump, TWAP (sold in chunks over time, optionally absorbing organic buys), or a partial sell.
- **Wallets that won't sell are filtered out.** Pool vaults, LP vaults, burn and incinerator addresses, exchange hot wallets, lock and vesting accounts, and the pump.fun curve are labeled and left out of sell impact.
- **Who is likely to sell.** Each holder gets a sell-likelihood score from cost basis, unrealized PnL, sell history, funding source and linked clusters.
- **Safe size.** The largest buy in SOL you could still exit under a slippage cap, now and after a top-5 TWAP.
- **Live sell alerts.** Watch wallets and get alerted when they sell. Alerts only: nothing is ever sold automatically.
- **Wallet confidence and SOL flow.** A 0 to 100 confidence score per wallet, with the reasons, its trades and its SOL transfers.

## Screenshots

| Floating glass overlay on a chart (`/overlay-demo`, Max top-5 sell) | Web panel with Max loaded |
| --- | --- |
| <img src="docs/screenshots/overlay-demo-max-top5.png" alt="Overlay demo showing the glass Aftershock panel and projected top-5 sell candles on Max" width="100%"> | <img src="docs/screenshots/panel-max-loaded.png" alt="Web panel with Max loaded, safe size and top holders" width="100%"> |

| What-if projection (Max, top 5 holders, instant) | Holders and confidence |
| --- | --- |
| <img src="docs/screenshots/what-if-top5.png" alt="What-if tab showing a top-5 holder sell projection for Max" width="100%"> | <img src="docs/screenshots/holders-confidence.png" alt="Full web view of Max with the top holders list and the Concentration tab" width="100%"> |

| Full web view | Sell alerts tab |
| --- | --- |
| <img src="docs/screenshots/web-app-full-view-max.png" alt="Full web view of Max with chart and holder panel" width="100%"> | <img src="docs/screenshots/alerts.png" alt="Alerts tab" width="100%"> |

All screenshots are real captures from the local app on December 31, 2026.

## Features

### Backend

- **Any Solana coin.** Resolves any mint or pair address: Meteora DBC and DAMM v1/v2, pump.fun bonding curves, PumpSwap, Raydium (including LaunchLab), Orca and more. Lowercased addresses from share links resolve to the canonical mint.
- **Fast load, lazy enrich.** Price, market cap and candles come back first. Holders, creator, bundles, labels and sell likelihood load after.
- **What-if engine** with `instant`, `twap` and `partial` modes, top-5, top-10, single-wallet and supply-share sellers, and projected candle paths for all three modes.
- **Non-seller exclusions** that classify pool vaults, LP vaults, burns, incinerator, CEX hot wallets, Streamflow, Jupiter and Meteora locks, the pump.fun curve, and program-owned accounts.
- **Sell likelihood** from estimated cost basis, unrealized PnL, sell history, funding source and linked clusters.
- **Safe size** search for the largest buy under an exit slippage cap, checked against the current pool and against a top-5 TWAP.
- **Sell alert stream** over Server-Sent Events, with a polling fallback and `Last-Event-ID` resume.
- **Wallet confidence (0 to 100)** and **wallet analytics** with trades and SOL flow.
- **Hosting basics:** CORS for Chrome extension origins and the hosted site, per-client rate limiting with `Retry-After`, `/v1/health`, and config from environment variables only.
- **Downloadable extension build:** `npm run build:extension` packages `extension/` into `public/downloads/aftershock-extension.zip`.
- **Read-only by design.** No wallet connection, no signing, no transactions, no automated exits.

### Frontend (UI/UX)

- **Chrome extension overlay.** Open the panel on a supported terminal and a transparent glass panel appears over the chart. Move it anywhere, collapse it, reload it.
- **Projected candles on the host chart.** Uses the terminal's own TradingView chart when it is reachable, and falls back to its own chart when it isn't.
- **One-tap what-ifs:** Top 5, Top 10, 5% supply, or click or drag a wallet onto the chart.
- **Sell modes** Instant, TWAP and Partial, with holder labels and exclusions.
- **PnL and sell-likelihood** per holder, plus **safe size**.
- **Confidence score** you can click for reasons, trades and SOL transfers.
- **Watch stars and sale alerts** per wallet.
- **Extension-first landing page** with the download button and a six-step install guide, and the web app (`/panel`) as the browser option.

## How it's built

```mermaid
flowchart LR
  subgraph Browser
    EXT["Chrome MV3 extension<br/>Axiom · GMGN · Dexscreener · fomo · pump.fun"]
    WEB["Next.js website<br/>landing + install guide · /panel"]
  end
  subgraph Server["Next.js route handlers (/v1/*)"]
    MW["CORS + rate limit middleware"]
    RES["resolve / live load / enrich"]
    WI["what-if: instant · TWAP · partial"]
    SS["safe size"]
    SL["sell likelihood + exclusions"]
    WC["wallet confidence + analytics"]
    SSE["sell alert SSE + polling"]
  end
  subgraph Data["Public data (keyless)"]
    RPC["Solana RPC"]
    DS["Dexscreener"]
    GT["GeckoTerminal"]
    RC["RugCheck"]
    JUP["Jupiter quotes"]
  end
  EXT -- "/v1/*" --> MW
  WEB -- "/v1/*" --> MW
  MW --> RES & WI & SS & SL & WC & SSE
  RES & WI & SS & SL & WC & SSE --> RPC & DS & GT & RC & JUP
```

### Stack

| Layer | Tools |
| --- | --- |
| Web app and API | Next.js 15 (App Router), React 19, TypeScript |
| Charts | TradingView lightweight-charts, the host terminal's TradingView chart via the extension bridge |
| Extension | Chrome Manifest V3, content scripts, main-world bridge, service worker |
| Chain | `@solana/web3.js` 1.x, `@meteora-ag/dynamic-bonding-curve-sdk`, `@meteora-ag/cp-amm-sdk` |

### Data sources

| Source | Used for |
| --- | --- |
| Solana RPC (public, keyless) | Mint info, holders, token accounts, transactions, pump.fun curve state |
| Dexscreener | Pools, liquidity, prices |
| GeckoTerminal | Pools, candles and trade tape when other sources are thin |
| RugCheck | Holder lists and known labels |
| Jupiter | Quotes for routes the pool math doesn't cover directly |
| Helius (optional `HELIUS_API_KEY`) | Deeper funding and SOL flow tracing; without it those fields say unknown |

The app works without any API key. For faster, more reliable chain reads, set `SOLANA_RPC_URL` to your own Solana RPC endpoint; otherwise it falls back across public keyless endpoints.

### Run locally

Requires Node.js 22.12 or newer.

```bash
npm install
npm run dev -- --hostname 127.0.0.1 --port 5321
```

- Landing page and install guide: [http://127.0.0.1:5321](http://127.0.0.1:5321)
- Web panel: [http://127.0.0.1:5321/panel](http://127.0.0.1:5321/panel)

| Script | Does |
| --- | --- |
| `npm run dev` | Start the website and API |
| `npm run build` / `npm start` | Production build and server |
| `npm run build:extension` | Build `public/downloads/aftershock-extension.zip` |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit and mainnet tests |
| `npm run stress` | Parallel stress test against `http://127.0.0.1:5321` |
| `npm run lint` | ESLint |

## Stress test

`scripts/stress` splits 186 checks into 8 shards and runs them as parallel worker processes: resolve/load, what-if modes, safe size, confidence/analytics, SSE alerts, edge cases, concurrency/rate limit/CORS/health, and extension/static. Each shard uses its own client key so parallel shards don't share a rate-limit bucket. HTTP 429 responses are retried with backoff and reported separately from real failures.

Final parallel run on December 31, 2026, 1:14 PM ET, against the local dev server:

**174 of 186 checks passed** in 768.1s wall time with 8 parallel workers. 0 checks were left rate-limited after retries. The app returned no HTTP 429 responses of its own; 6 upstream RPC rate-limit errors were seen during checks.

| Shard | Checks | Passed | Failed | Time |
| --- | ---: | ---: | ---: | ---: |
| resolve-load | 28 | 26 | 2 | 376.3s |
| what-if | 33 | 32 | 1 | 448.6s |
| safe-size | 13 | 8 | 5 | 312.8s |
| confidence-analytics | 25 | 21 | 4 | 768.1s |
| sse-alerts | 10 | 10 | 0 | 135.7s |
| edge-cases | 37 | 37 | 0 | 62.0s |
| infra | 25 | 25 | 0 | 104.0s |
| extension-static | 15 | 15 | 0 | 2.4s |

The 12 failures were timeouts or "ran out of time" answers from public RPC and holder lookups under parallel load (holder snapshots for safe size and what-if on GME, SAN and DUPE, resolve on LaunchLab and PYUSD), safe size reporting "not a Solana mint or pool" for LaunchLab and BONK during that load, and token analytics on Max, GME and Fartcoin exceeding the 120s check timeout. Full results: [docs/stress/results.md](docs/stress/results.md).

Earlier parallel run the same day, before the dust-pool fix: 164 of 186 passed in 720.9s.

```bash
npm run dev -- --hostname 127.0.0.1 --port 5321
npm run stress
```

## Repo map

```
extension/          Chrome MV3 extension (content scripts, bridge, glass panel CSS, popup)
public/downloads/   Downloadable extension zip
src/app/            Landing page, /panel web app, /v1/* API routes
src/components/     Web app views (trader view, analytics, chart)
src/lib/live-token/ Resolve, load, holders, candles, exclusions for any Solana coin
src/lib/what-if/    What-if sell engine (instant, TWAP, partial)
src/lib/safe-size/  Safe size search
src/lib/sell-likelihood/  PnL, sell history, clusters, likelihood score
src/lib/wallet-confidence/ and wallet-analytics/  Confidence score and wallet analytics
src/lib/wallet-watch/     Watched wallets and sell alert stream
scripts/            build-extension.mjs and the stress harness
tests/              Unit and mainnet tests
docs/               Screenshots and stress results
```

## Honest limits

- **Read-only.** Aftershock never connects a wallet, signs, trades, or exits a position. It is analysis, not financial advice.
- **Projections are mechanical scenarios, not forecasts.** A what-if shows what a sell of that size would do to the pool math. Real traders react.
- **Keyless data has gaps.** Without `HELIUS_API_KEY`, deeper funding and SOL flow fields can read unknown. Unknown is never shown as zero.
- **Public RPC rate limits** can slow holder lookups; the app reports partial results or asks you to retry instead of guessing.

## Disclaimer

Aftershock is read-only analysis for research and education. It does not connect wallets, place trades, or provide financial advice. Always do your own research.
