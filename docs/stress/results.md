# Stress test results

Target: http://127.0.0.1:5321. Started 2026-12-31T18:14:02.962Z. Wall time 768.1s with 8 parallel workers.

**174 of 186 checks passed.** Failed: 12. Still rate-limited by upstream RPC after retries: 0.

HTTP requests sent: 595. App-level HTTP 429 responses: 0 (retried with backoff: 0). Upstream RPC rate-limit errors hit during checks: 6.

| Shard | Checks | Passed | Failed | Rate-limited | Shard time |
| --- | ---: | ---: | ---: | ---: | ---: |
| resolve-load | 28 | 26 | 2 | 0 | 376.3s |
| what-if | 33 | 32 | 1 | 0 | 448.6s |
| safe-size | 13 | 8 | 5 | 0 | 312.8s |
| confidence-analytics | 25 | 21 | 4 | 0 | 768.1s |
| sse-alerts | 10 | 10 | 0 | 0 | 135.7s |
| edge-cases | 37 | 37 | 0 | 0 | 62.0s |
| infra | 25 | 25 | 0 | 0 | 104.0s |
| extension-static | 15 | 15 | 0 | 0 | 2.4s |

| Result | Shard | Check | Time | Note |
| --- | --- | --- | ---: | --- |
| PASS | resolve-load | resolve Max (PumpSwap, Token-2022) | 586ms | kind=mint dex=pumpswap method=aggregator |
| PASS | resolve-load | resolve GME (Meteora DBC) | 8431ms | kind=mint dex=meteora-dbc method=dbc |
| PASS | resolve-load | resolve SAN (Meteora DAMM v2) | 16ms | kind=mint dex=meteora-damm-v2 method=damm-v2 |
| PASS | resolve-load | resolve pump.fun curve (pre-bond, Token-2022) | 13089ms | kind=mint dex=pumpfun-curve method=aggregator |
| PASS | resolve-load | resolve Fartcoin Raydium pair | 287ms | kind=pair dex=raydium method=aggregator |
| PASS | resolve-load | resolve Fartcoin mint | 4584ms | kind=mint dex=raydium method=aggregator |
| PASS | resolve-load | resolve Fartcoin pair lowercased | 6912ms | kind=pair dex=raydium method=aggregator |
| PASS | resolve-load | resolve DUPE (Meteora DAMM v1) | 110ms | kind=mint dex=meteora method=aggregator |
| FAIL | resolve-load | resolve Raydium LaunchLab (Token-2022) | 2289ms | resolve: HTTP 400 invalid-request This operation was aborted |
| PASS | resolve-load | resolve BONK | 332ms | kind=mint dex=orca method=aggregator |
| FAIL | resolve-load | resolve PYUSD (Token-2022) | 60006ms | resolve: request failed (timeout) |
| PASS | resolve-load | resolve Dust PumpSwap pair (~0 reserve) | 20009ms | kind=pair dex=pumpswap method=aggregator |
| PASS | resolve-load | resolve pump.fun curve #2 | 46059ms | kind=mint dex=pumpfun method=aggregator |
| PASS | resolve-load | live load Max (PumpSwap, Token-2022) | 6076ms | Max candles=5 method=aggregator mcapUsd=3237471.37 6075ms |
| PASS | resolve-load | live load GME (Meteora DBC) | 30274ms | GME candles=0 method=dbc mcapUsd=2083.70 17618ms |
| PASS | resolve-load | live load SAN (Meteora DAMM v2) | 7699ms | SAN candles=93 method=damm-v2 mcapUsd=123648.91 7699ms |
| PASS | resolve-load | live load pump.fun curve (pre-bond, Token-2022) | 25030ms | 8HzL candles=0 method=aggregator mcapUsd=1749.22 25030ms |
| PASS | resolve-load | live load Fartcoin Raydium pair | 9639ms | Fartcoin candles=0 method=aggregator mcapUsd=59736120.19 9639ms |
| PASS | resolve-load | live load DUPE (Meteora DAMM v1) | 9333ms | DUPE candles=0 method=aggregator mcapUsd=296906.90 9333ms |
| PASS | resolve-load | live load Raydium LaunchLab (Token-2022) | 83912ms | AutU candles=0 method=aggregator mcapUsd=null 11630ms |
| PASS | resolve-load | live load Dust PumpSwap pair (~0 reserve) | 11025ms | P27 candles=0 method=aggregator mcapUsd=869993.51 11025ms |
| PASS | resolve-load | live load PYUSD (Token-2022) | 25329ms | PYUSD candles=0 method=aggregator mcapUsd=683492379.75 25329ms |
| PASS | resolve-load | live load BONK | 1838ms | Bonk candles=0 method=aggregator mcapUsd=167104419.34 1838ms |
| PASS | resolve-load | resolve via GET query | 35ms |  |
| PASS | resolve-load | GET /v1/live/:address snapshot | 720ms | 720ms |
| PASS | resolve-load | pasted pair resolves to its mint and pins the pair | 11ms |  |
| PASS | resolve-load | lowercased pair resolves to canonical mint | 6ms |  |
| PASS | resolve-load | load with 60s candle interval | 2657ms | interval=60 candles=0 |
| PASS | what-if | what-if top5-instant on Max (PumpSwap, Token-2022) | 4886ms | move=-9734bps sellers=5 excluded=1 candles=8 method=aggregator 4886ms |
| PASS | what-if | what-if top10-instant on Max (PumpSwap, Token-2022) | 1627ms | move=-9890bps sellers=10 excluded=1 candles=8 method=aggregator 1627ms |
| PASS | what-if | what-if supply-5pct on Max (PumpSwap, Token-2022) | 1272ms | move=-8868bps sellers=1 excluded=0 candles=8 method=aggregator 1272ms |
| PASS | what-if | what-if top5-twap on Max (PumpSwap, Token-2022) | 2572ms | move=-9730bps sellers=5 excluded=1 candles=8 method=aggregator 2572ms |
| PASS | what-if | what-if top5-partial on Max (PumpSwap, Token-2022) | 3561ms | move=-9216bps sellers=5 excluded=1 candles=8 method=aggregator 3561ms |
| PASS | what-if | what-if single top holder on Max (PumpSwap, Token-2022) | 26352ms | wallet=AvGiSd move=-8155bps |
| FAIL | what-if | what-if top5-instant on GME (Meteora DBC) | 27397ms | top5-instant: HTTP 400 holders-unavailable Holder lookup ran out of time. Try again in a moment. |
| PASS | what-if | what-if top10-instant on GME (Meteora DBC) | 10171ms | move=-2025bps sellers=10 excluded=3 candles=8 method=constant-product 10171ms |
| PASS | what-if | what-if supply-5pct on GME (Meteora DBC) | 12352ms | move=-1038bps sellers=1 excluded=0 candles=8 method=constant-product 12352ms |
| PASS | what-if | what-if top5-twap on GME (Meteora DBC) | 26664ms | move=-1887bps sellers=5 excluded=3 candles=8 method=dbc 26663ms |
| PASS | what-if | what-if top5-partial on GME (Meteora DBC) | 32749ms | move=-1018bps sellers=5 excluded=3 candles=8 method=constant-product 32749ms |
| PASS | what-if | what-if single top holder on GME (Meteora DBC) | 80852ms | wallet=ESkvUv move=-818bps |
| PASS | what-if | what-if top5-instant on SAN (Meteora DAMM v2) | 10387ms | move=-9289bps sellers=5 excluded=1 candles=8 method=aggregator 10387ms |
| PASS | what-if | what-if top10-instant on SAN (Meteora DAMM v2) | 10192ms | move=-9648bps sellers=10 excluded=1 candles=8 method=aggregator 10192ms |
| PASS | what-if | what-if supply-5pct on SAN (Meteora DAMM v2) | 6274ms | move=-6088bps sellers=1 excluded=0 candles=8 method=aggregator 6274ms |
| PASS | what-if | what-if top5-twap on SAN (Meteora DAMM v2) | 30021ms | move=-9287bps sellers=5 excluded=1 candles=8 method=damm-v2 30020ms |
| PASS | what-if | what-if top5-partial on SAN (Meteora DAMM v2) | 28654ms | move=-8227bps sellers=5 excluded=1 candles=8 method=aggregator 28654ms |
| PASS | what-if | what-if single top holder on SAN (Meteora DAMM v2) | 34084ms | wallet=BMB5N5 move=-6613bps |
| PASS | what-if | what-if top5-instant on pump.fun curve (pre-bond, Token-2022) | 12065ms | move=-265bps sellers=5 excluded=1 candles=8 method=aggregator 12064ms |
| PASS | what-if | what-if top10-instant on pump.fun curve (pre-bond, Token-2022) | 2522ms | move=-339bps sellers=10 excluded=1 candles=8 method=constant-product 2522ms |
| PASS | what-if | what-if supply-5pct on pump.fun curve (pre-bond, Token-2022) | 4327ms | move=-888bps sellers=1 excluded=0 candles=8 method=constant-product 4327ms |
| PASS | what-if | what-if top5-twap on pump.fun curve (pre-bond, Token-2022) | 1669ms | move=-276bps sellers=5 excluded=1 candles=8 method=constant-product 1669ms |
| PASS | what-if | what-if top5-partial on pump.fun curve (pre-bond, Token-2022) | 375ms | move=-140bps sellers=5 excluded=1 candles=8 method=constant-product 375ms |
| PASS | what-if | what-if single top holder on pump.fun curve (pre-bond, Token-2022) | 25234ms | wallet=CZH58u move=-147bps |
| PASS | what-if | what-if top5-instant on Fartcoin Raydium pair | 2630ms | move=-9815bps sellers=5 excluded=2 candles=8 method=aggregator 2630ms |
| PASS | what-if | what-if top10-instant on Fartcoin Raydium pair | 430ms | move=-9917bps sellers=10 excluded=2 candles=8 method=aggregator 430ms |
| PASS | what-if | what-if supply-5pct on Fartcoin Raydium pair | 143ms | move=-8533bps sellers=1 excluded=0 candles=8 method=aggregator 143ms |
| PASS | what-if | what-if top5-twap on Fartcoin Raydium pair | 579ms | move=-9815bps sellers=5 excluded=2 candles=8 method=aggregator 579ms |
| PASS | what-if | what-if top5-partial on Fartcoin Raydium pair | 4649ms | move=-9427bps sellers=5 excluded=2 candles=8 method=aggregator 4649ms |
| PASS | what-if | what-if single top holder on Fartcoin Raydium pair | 28154ms | wallet=CLNEVw move=-8504bps |
| PASS | what-if | what-if returns instant/twap/partial candle paths | 6994ms | instant=8 twap=8 partial=8 |
| PASS | what-if | TWAP with organic buy absorption | 8587ms | chunks=6 organic=unknown |
| PASS | what-if | what-if supply 5% on dust pair degrades cleanly | 173ms | ok move=0bps |
| PASS | safe-size | safe size Max (PumpSwap, Token-2022) | 3234ms | maxBuySol=69.193 cap=500bps limiting=now curve=12 3233ms |
| FAIL | safe-size | safe size GME (Meteora DBC) | 21742ms | safe-size: HTTP 400 holders-unavailable Safe-size top-5 path needs a holder snapshot. |
| FAIL | safe-size | safe size SAN (Meteora DAMM v2) | 8062ms | safe-size: HTTP 400 holders-unavailable Safe-size top-5 path needs a holder snapshot. |
| PASS | safe-size | safe size pump.fun curve (pre-bond, Token-2022) | 23944ms | maxBuySol=1.324 cap=500bps limiting=now curve=12 23944ms |
| PASS | safe-size | safe size Fartcoin Raydium pair | 11603ms | maxBuySol=1569.158 cap=500bps limiting=now curve=12 11603ms |
| PASS | safe-size | safe size Fartcoin mint | 6054ms | maxBuySol=1569.158 cap=500bps limiting=now curve=12 6053ms |
| FAIL | safe-size | safe size DUPE (Meteora DAMM v1) | 15563ms | safe-size: HTTP 400 holders-unavailable Safe-size top-5 path needs a holder snapshot. |
| FAIL | safe-size | safe size Raydium LaunchLab (Token-2022) | 24572ms | safe-size: HTTP 400 unknown-address Address is not a Solana mint or pool. |
| FAIL | safe-size | safe size BONK | 38534ms | safe-size: HTTP 400 unknown-address Address is not a Solana mint or pool. |
| PASS | safe-size | safe size with 100 bps exit cap on Max | 34984ms | maxBuySol=10.541 |
| PASS | safe-size | safe size with 1000 bps exit cap on Max | 32982ms | maxBuySol=149.839 |
| PASS | safe-size | larger exit cap never gives a smaller safe size (Max) | 62800ms | 100bps=10.541 SOL, 1000bps=149.839 SOL |
| PASS | safe-size | safe size on dust pair degrades cleanly | 28706ms | clean error unknown-address |
| PASS | confidence-analytics | enrich holders + exclusions + sell likelihood on Max (PumpSwap, Token-2022) | 12588ms | holders=19 excluded=1 [pool-vault] likelihoods=,,,, 12587ms |
| PASS | confidence-analytics | GET enrich on Max (PumpSwap, Token-2022) | 13809ms |  |
| PASS | confidence-analytics | wallet confidence on Max (PumpSwap, Token-2022) | 44630ms | scores=null,null,null 31415ms |
| PASS | confidence-analytics | wallet analytics + SOL flow on Max (PumpSwap, Token-2022) | 5168ms | wallets=2 trades=0 solFlowHops=0 helius=false 5168ms |
| PASS | confidence-analytics | enrich holders + exclusions + sell likelihood on GME (Meteora DBC) | 12033ms | holders=17 excluded=3 [curve-vault,program-owned,damm-vault] likelihoods=0,4,3,2,0 12033ms |
| PASS | confidence-analytics | GET enrich on GME (Meteora DBC) | 12034ms |  |
| PASS | confidence-analytics | wallet confidence on GME (Meteora DBC) | 24089ms | scores=null,null,null 12039ms |
| PASS | confidence-analytics | wallet analytics + SOL flow on GME (Meteora DBC) | 4033ms | wallets=2 trades=0 solFlowHops=0 helius=false 4032ms |
| FAIL | confidence-analytics | enrich holders + exclusions + sell likelihood on SAN (Meteora DAMM v2) | 54919ms | no holders: Holder lookup ran out of time. Try again in a moment. |
| PASS | confidence-analytics | GET enrich on SAN (Meteora DAMM v2) | 12045ms |  |
| PASS | confidence-analytics | wallet confidence on SAN (Meteora DAMM v2) | 54150ms | scores=null,null,null,null,null,null,null,null,null,null 12055ms |
| PASS | confidence-analytics | wallet analytics + SOL flow on SAN (Meteora DAMM v2) | 12034ms | wallets=10 trades=0 solFlowHops=0 helius=false 12034ms |
| PASS | confidence-analytics | enrich holders + exclusions + sell likelihood on pump.fun curve (pre-bond, Token-2022) | 41669ms | holders=15 excluded=2 [pumpfun-bonding-curve,program-owned] likelihoods=,,,, 16655ms |
| PASS | confidence-analytics | GET enrich on pump.fun curve (pre-bond, Token-2022) | 22966ms |  |
| PASS | confidence-analytics | wallet confidence on pump.fun curve (pre-bond, Token-2022) | 20087ms | scores=null,100,100 12028ms |
| PASS | confidence-analytics | wallet analytics + SOL flow on pump.fun curve (pre-bond, Token-2022) | 7036ms | wallets=2 trades=1 solFlowHops=0 helius=false 7036ms |
| PASS | confidence-analytics | enrich holders + exclusions + sell likelihood on Fartcoin Raydium pair | 11115ms | holders=18 excluded=2 [lp-vault,program-owned] likelihoods=5,4,4,4,3 11115ms |
| PASS | confidence-analytics | GET enrich on Fartcoin Raydium pair | 12014ms |  |
| PASS | confidence-analytics | wallet confidence on Fartcoin Raydium pair | 16373ms | scores=89,null,null 4339ms |
| PASS | confidence-analytics | wallet analytics + SOL flow on Fartcoin Raydium pair | 6010ms | wallets=2 trades=0 solFlowHops=0 helius=false 6010ms |
| FAIL | confidence-analytics | token analytics on Max (PumpSwap, Token-2022) | 120005ms | token-analytics: request failed (timeout) |
| FAIL | confidence-analytics | token analytics on GME (Meteora DBC) | 120002ms | token-analytics: request failed (timeout) |
| FAIL | confidence-analytics | token analytics on Fartcoin mint | 120006ms | token-analytics: request failed (timeout) |
| PASS | confidence-analytics | wallet confidence via GET | 9082ms |  |
| PASS | confidence-analytics | watch-rules accepts an alert rule (alerts only) | 162ms | clean error invalid-request: A watch rule needs a condition. |
| PASS | sse-alerts | sell alert SSE connects and sends ready | 12642ms | first event 38ms, events=ready |
| PASS | sse-alerts | sell alert SSE stays open for heartbeat/sell events | 61636ms | heartbeat after ready |
| PASS | sse-alerts | sell alert SSE accepts Last-Event-ID resume | 34ms | resumed from v1:1798740917:ready |
| PASS | sse-alerts | sell alert polling fallback on Max (PumpSwap, Token-2022) | 10259ms | sells=0 target=5000ms 10259ms |
| PASS | sse-alerts | sell alert polling fallback on pump.fun curve (pre-bond, Token-2022) | 22031ms | sells=0 target=5000ms 10017ms |
| PASS | sse-alerts | sell alert polling fallback on GME (Meteora DBC) | 18978ms | sells=0 target=5000ms 6939ms |
| PASS | sse-alerts | sell alert polling via POST | 7715ms |  |
| PASS | sse-alerts | live snapshot SSE /v1/live/:address/subscribe | 2215ms | 1 events, first 2214ms |
| PASS | sse-alerts | sell alert SSE with bad mint returns error envelope | 41ms |  |
| PASS | sse-alerts | wallet-watch tape on Max | 142ms | clean error invalid-request |
| PASS | edge-cases | resolve rejects/handles bad address (empty) | 775ms | HTTP 400 invalid-request |
| PASS | edge-cases | resolve rejects/handles bad address (garbage) | 388ms | HTTP 400 invalid-request |
| PASS | edge-cases | resolve rejects/handles bad address (short) | 101ms | HTTP 400 invalid-request |
| PASS | edge-cases | resolve rejects/handles bad address (non-base58) | 1722ms | HTTP 400 invalid-request |
| PASS | edge-cases | resolve rejects/handles bad address (too-long) | 1610ms | HTTP 400 invalid-request |
| PASS | edge-cases | resolve rejects/handles bad address (html) | 10ms | HTTP 400 invalid-request |
| PASS | edge-cases | resolve rejects/handles bad address (valid-but-unknown) | 3205ms | HTTP 400 unknown-address |
| PASS | edge-cases | load rejects bad address (empty) | 819ms | HTTP 400 invalid-request |
| PASS | edge-cases | load rejects bad address (garbage) | 280ms | HTTP 400 invalid-request |
| PASS | edge-cases | load rejects bad address (short) | 9ms | HTTP 400 invalid-request |
| PASS | edge-cases | load rejects bad address (non-base58) | 3498ms | HTTP 400 invalid-request |
| PASS | edge-cases | load rejects bad address (too-long) | 2300ms | HTTP 400 invalid-request |
| PASS | edge-cases | resolve POST without JSON body | 453ms |  |
| PASS | edge-cases | load POST without address | 656ms |  |
| PASS | edge-cases | a wallet address (not a mint) is handled without 5xx | 9553ms | clean error unknown-address |
| PASS | edge-cases | wrapped SOL mint is handled without 5xx | 25275ms | ok |
| PASS | edge-cases | what-if rejects bad input (nobody) | 8720ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (bad-address) | 152ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (share-0) | 13ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (share-10001) | 9ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (share-float) | 8ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (share-string) | 18ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (bad-preset) | 9ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (bad-mode) | 9ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (bad-wallet) | 31ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (missing-share) | 14ms | HTTP 400 invalid-request |
| PASS | edge-cases | what-if rejects bad input (negative-duration) | 28ms | HTTP 400 invalid-request |
| PASS | edge-cases | safe size rejects bad input (bad-address) | 27ms | HTTP 400 invalid-request |
| PASS | edge-cases | safe size rejects bad input (cap-0) | 29ms | HTTP 400 invalid-request |
| PASS | edge-cases | safe size rejects bad input (cap-negative) | 19ms | HTTP 400 invalid-request |
| PASS | edge-cases | safe size rejects bad input (cap-huge) | 20ms | HTTP 400 invalid-request |
| PASS | edge-cases | safe size rejects bad input (nobody) | 10ms | HTTP 400 invalid-request |
| PASS | edge-cases | confidence rejects bad wallet | 9ms |  |
| PASS | edge-cases | wallet analytics rejects bad mint | 727ms |  |
| PASS | edge-cases | token analytics rejects bad mint | 155ms |  |
| PASS | edge-cases | unknown /v1 route returns 404, not 5xx | 1109ms |  |
| PASS | edge-cases | GET on POST-only /v1/what-if does not 5xx | 264ms | HTTP 405 |
| PASS | infra | GET /v1/health | 471ms | contract 1.2.0 471ms |
| PASS | infra | GET /v1/engine capability flags | 862ms | {"anySolanaMintOrPair":true,"heliusConfigured":false,"corsChromeExtension":true,"corsHostedSite":true,"whatIfModes":["instant","twap","partial"],"nonSellerExclusions":true,"sellLikelihood":true,"safeSize":true,"sellAlertStream":true,"health":true,"rateLimit":true,"configEnvOnly":true} |
| PASS | infra | health responds quickly (p50 of 10 < 1s) | 984ms | p50=7ms max=618ms |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/resolve | 4ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/live/load | 3ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/live/enrich | 6ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/what-if | 3ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/safe-size | 4ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/wallet-confidence | 3ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/wallet-analytics | 3ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/token-analytics | 5ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/wallet-watch/sells | 3ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/wallet-watch/sells/subscribe | 3ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/health | 4ms | HTTP 204 |
| PASS | infra | CORS preflight from Chrome extension origin on /v1/engine | 3ms | HTTP 204 |
| PASS | infra | actual POST from extension origin carries ACAO | 5008ms |  |
| PASS | infra | localhost web origin allowed | 6ms |  |
| PASS | infra | unknown web origin is not granted ACAO | 4ms | HTTP 204 ACAO=null |
| PASS | infra | preflight allows Last-Event-ID header | 9ms |  |
| PASS | infra | burst: 100 simultaneous /v1/health | 557ms | 100/100 ok, wall 557ms, p50=356ms p95=543ms max=544ms |
| PASS | infra | burst: 40 simultaneous resolve across coins | 65882ms | 40/40 ok, 0 x 429, wall 31548ms, p50=17066ms p95=31417ms max=31529ms |
| PASS | infra | burst: 30 simultaneous mixed what-if / load / safe-size | 13665ms | 26 ok, 4 clean 4xx, 0 x 429, wall 13663ms, p50=7130ms p95=10485ms max=13662ms |
| PASS | infra | burst: 10 simultaneous sell-alert SSE connections | 12112ms | 10/10 ready, wall 88ms |
| PASS | infra | rate limit returns 429 + Retry-After after the window max | 4216ms | 429 on request #121, Retry-After=57s; health exempt |
| PASS | infra | /v1 responses are Cache-Control: no-store | 199ms |  |
| PASS | extension-static | extension manifest is MV3 and references existing files | 1ms | Aftershock v6.0.0; files=bridge.js,client.js,fixtures.js,content.js,worker.js,options.html |
| PASS | extension-static | extension matches terminals (Axiom, GMGN, Dexscreener, fomo, pump.fun) | 3ms | *://*.axiom.trade/* *://*.fomo.family/* *://*.dexscreener.com/* *://*.gmgn.ai/* https://pump.fun/* https://*.pump.fun/* |
| PASS | extension-static | extension asks for no wallet/tabs/scripting permissions | 0ms | permissions=storage |
| PASS | extension-static | extension scripts parse | 3ms | 6 scripts parse |
| PASS | extension-static | extension has no signing or sendTransaction path | 0ms |  |
| PASS | extension-static | page / renders | 775ms | 773ms |
| PASS | extension-static | page /panel renders | 384ms | 384ms |
| PASS | extension-static | page /panel?token=6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh renders | 101ms | 101ms |
| PASS | extension-static | page /overlay-demo renders | 680ms | 679ms |
| PASS | extension-static | page /overlay-demo?token=8HzL8naU9BFzFxmHfZ9o3oQH8d82pT9hKpHuNqYKpump renders | 87ms | 87ms |
| PASS | extension-static | overlay-demo serves extension asset content.js | 342ms |  |
| PASS | extension-static | overlay-demo serves extension asset panel.css | 7ms |  |
| PASS | extension-static | overlay-demo serves extension asset client.js | 5ms |  |
| PASS | extension-static | overlay-demo serves extension asset bridge.js | 6ms |  |
| PASS | extension-static | repo has README and package scripts | 0ms | scripts=dev,build,start,lint,typecheck,test,stress,build:extension |
