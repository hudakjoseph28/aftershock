# Aftershock v6 for Chrome

Read-only Solana analysis and in-panel alerts. The extension has no wallet connection, signing or execution path.

## Install

1. In the repository root, use Node 22.12+ and run `npm ci` if dependencies are missing. Start the local website and API with `npm run dev -- --hostname 127.0.0.1 --port 5321`.
2. Go to `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select this **extension/** directory containing manifest.json. The extension itself requires no build.
3. Pin Aftershock from the Chrome extensions menu. The extension uses the hosted API at `https://aftershock-solana.vercel.app` by default. Developers can point it at a local server with the hidden storage key `base` (`chrome.storage.local.set({ base: "http://127.0.0.1:5321" })` in the service worker console); there is no setting for this in the UI. Only public addresses and analysis requests are sent, with credentials omitted.
4. Refresh already open terminal tabs once after installation or an extension reload. Subsequent in-app token changes are detected automatically.

Supported Solana routes include Axiom /token/, /meme/ and /t/, Dexscreener /solana/, GMGN /sol/token/ (including referral prefixes), fomo /tokens/solana/ and /x/solana/, and pump.fun /coin/ (including subdomains). The API resolves the original path address including lowercase shares and pinned pairs. A redirect to a non-token page hides the panel.

## Use

- On pump.fun, the panel opens below the header on the left and starts collapsed on narrow screens. Use **+** to expand it.
- Drag the header to reposition. Use − to collapse, ↻ to reload the snapshot, or **Clear** to remove a projection.
- Select **Top 5**, **Top 10**, or **5% supply**. Click a wallet address or drag it onto the chart for a full-bag simulation. Pink candles show a mechanical scenario, not a forecast.
- Click the confidence score for reasons, trades and SOL transfers. Scores of 80–100 look safe, 40–79 are mixed and 0–39 are concerning. Unknown means insufficient evidence.
- Star a holder to watch for sales of at least 0.1% of supply in 60 seconds. **Manage sale alerts** accepts a public address or edits an existing threshold. The active token polls every 10 seconds while open. Watches are per tab and mint until reload. **Open full view** passes the resolved mint and watched addresses.
- Locked, unsaved drawings use the visible TradingView chart's last close, bar time and interval. The close incorporates the host's price or market-cap convention and quote currency. If the API, chart identity, scale or drawing methods are unavailable, the panel uses its own 5-minute chart. Unsupported cross-origin frames are skipped.

## Demo and verification

Open [the simulated host](http://127.0.0.1:5321/overlay-demo) without installing the extension. It serves the same scripts and stylesheet, calls its own origin, and exposes a simulated chart API. Switch samples, timeframe, price/cap or quote unit, and A custom mint or pair can be passed with `?token=`.

The **Demo fixture** badge identifies synthetic sample data for GME (2hLvo…BAGS) and Max (6n4ev…GrHh) only, shown with a "Sample data" badge. A missing /v1/resolve (404) or network failure enables a complete isolated sample. It retries resolution every 15 seconds. Live responses, including errors and missing wallet evidence, never get filled with sample values. Fixture watches can be selected for the full-view link but alerts are paused. Other tokens need the v6 backend.

Run `node --test tests/aftershock-extension.test.mjs` from the repository root for asset, routing, fallback, sample and chart checks.
