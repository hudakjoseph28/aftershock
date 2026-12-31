// One self-contained dataset per sample. Never supplement a live snapshot.
globalThis.aftershockFixture = (address) => {
  const samples = [
    "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS",
    "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh",
  ];
  const mint = samples.find(
    (m) => m === address || m.toLowerCase() === address,
  );
  if (!mint) return;
  const san = mint === samples[0],
    symbol = san ? "SAN" : "6n4ev",
    price = san ? 0.0000125 : 0.0000328;
  let seed = san ? 31 : 94;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const key = () =>
    "ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(random() * 12)] +
    Array.from(
      { length: 43 },
      () =>
        "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[
          Math.floor(random() * 58)
        ],
    ).join("");
  const poolAddress = key(),
    quoteMethod = san ? "dbc" : "aggregator",
    now = Math.floor(Date.now() / 1000);
  const identity = {
    mint,
    symbol,
    inputKind: "mint",
    quoteMethod,
    primaryPool: {
      poolAddress,
      dex: san ? "Meteora DBC" : "PumpSwap",
      quoteSymbol: "SOL",
      quoteMint: "So11111111111111111111111111111111111111112",
    },
  };
  const holders = [482, 319, 246, 187, 151, 143, 110, 91, 85, 72, 58, 41].map(
    (supplyShareBps, i) => ({
      label: ["Creator", "Early buyer"][i],
      unrealizedPnlMultiple: [3.05, 0.82, 1.25, null][i % 4],
      sellLikelihood: [72, 45, 18, null][i % 4],
      sellLikelihoodReasons:
        i % 4 === 3 ? [] : ["Sold a third of the observed bag."],
      owner: key(),
      amount: String(supplyShareBps * 100000),
      supplyShareBps,
      isPoolInventory: false,
    }),
  );
  const value = (n) => n.toFixed(12);
  const levels = (p) => ({
    priceQuote: value(p),
    marketCapQuote: String(p * 1e9),
    marketCapUsd: String(p * 150e9),
  });
  let close = price;
  const candles = Array.from({ length: 180 }, (_, i) => {
    const open = close * (1 + (random() - 0.54) * 0.047);
    const c = {
      t: Math.floor(now / 300) * 300 - i * 300,
      open: value(open),
      close: value(close),
      high: value(Math.max(open, close) * (1 + random() * 0.015)),
      low: value(Math.min(open, close) * (1 - random() * 0.017)),
      volumeQuote: (10 + random() * 160).toFixed(2),
    };
    close = open;
    return c;
  }).reverse();
  const snapshot = {
    ...identity,
    ...levels(price),
    supply: "1000000000",
    pool: { price: value(price), poolAddress },
    candles,
    holders,
    excluded: [
      { owner: poolAddress, label: "Pool vault", exclusionKind: "pool-vault" },
      { owner: key(), label: "Vesting", exclusionKind: "streamflow-lock" },
    ],
  };
  function confidence(wallet) {
    const i = holders.findIndex((h) => h.owner === wallet),
      share = holders[i].supplyShareBps / 100;
    const factors = [
      [
        -Math.max(0, Math.round(((share - 1) * 20) / 9)),
        share + "% of supply in this wallet.",
      ],
      i % 3 === 0 && i !== 3
        ? [-12, "Paper gains equal 32% of pool liquidity."]
        : [null, "Cost basis unknown."],
      i % 4 === 0
        ? [-20, "Same-slot buys suggest a bundle."]
        : [0, "No bundle detected."],
      i === 3
        ? [null, "Funding unknown."]
        : i % 2 === 0
          ? [-8, "Funded by another top holder."]
          : [0, "No shared funding detected."],
      [-10, "Sold a third of its observed bag today."],
      i === 3
        ? [null, "Trace unavailable."]
        : i % 4 === 0
          ? [-10, "A linked wallet bought back."]
          : [0, "No buyback observed."],
    ].map(([points, detail]) => ({ points, detail }));
    return {
      wallet,
      score:
        factors.filter((f) => f.points === null).length >= 3
          ? null
          : 100 + factors.reduce((sum, f) => sum + f.points, 0),
      factors,
    };
  }
  const recipients = holders.map(() => [key(), key()]);
  function analytics(wallet) {
    const i = holders.findIndex((h) => h.owner === wallet);
    const trades = ["sell", "buy", "buy"].map((side, j) => {
      const tokenAmount = String(
          Math.round(+holders[i].amount * [0.5, 0.9, 0.6][j]),
        ),
        quoteAmount = (tokenAmount * price * [0.98, 0.89, 0.78][j]).toFixed(2);
      return {
        id: String(j),
        wallet,
        side,
        tokenAmount,
        quoteAmount,
        timestampUnix: now - [95, 8240, 19310][j],
        explanation:
          side === "sell"
            ? `Sold ${tokenAmount} ${symbol} for ${quoteAmount} SOL.`
            : `Spent ${quoteAmount} SOL to buy ${tokenAmount} ${symbol}.`,
      };
    });
    const [to, second] = recipients[i];
    return {
      wallet,
      trades,
      solFlows:
        i === 3
          ? []
          : [
              {
                traceStatus: "complete",
                linkedWalletBoughtBack: i % 4 === 0,
                recipientBoughtBack: false,
                hops: [
                  { from: wallet, to, solAmount: trades[0].quoteAmount },
                  {
                    from: to,
                    to: second,
                    solAmount: (trades[0].quoteAmount * 0.8).toFixed(2),
                  },
                ],
              },
            ],
    };
  }
  return (route, body) => {
    switch (route) {
      case "engine":
        return {
          engine: { contractVersion: "1.2.0" },
          capabilities: {
            whatIfModes: ["instant", "twap", "partial"],
            nonSellerExclusions: true,
            sellLikelihood: true,
            safeSize: true,
          },
        };
      case "safe-size":
        return {
          mint,
          maxBuySol: san ? "18.4" : "7.2",
          maxExitSlippageBps: 500,
          limitingScenario: "after-top-5-twap",
        };
      case "resolve":
        return identity;
      case "live/load":
      case "live/enrich":
        return { snapshot };
      case "wallet-confidence":
        return { mint, wallets: body.wallets.map(confidence) };
      case "wallet-analytics":
      case "wallet-watch":
        return {
          mint,
          wallets: body.wallets.map(analytics),
          freshness: { tape: { status: "fresh" } },
        };
      case "watch-rules":
        return { results: body.rules.map(() => ({ fired: false })) };
      case "what-if": {
        const selected = body.wallets
          ? holders.filter((h) => body.wallets.includes(h.owner))
          : holders.slice(0, body.preset === "top-5-holders" ? 5 : 10);
        const {
          mode = "instant",
          chunkCount = 6,
          durationMinutes = 5,
          partialShareBps = 2500,
        } = body;
        const count = mode === "twap" ? chunkCount : 8;
        const amount =
          body.preset === "supply-share"
            ? 5e7
            : selected.reduce((s, h) => s + Number(h.amount), 0) *
              (mode === "partial" ? partialShareBps / 10000 : 1);
        const reserve = san ? 6e8 : 4e8,
          ratio = (reserve / (reserve + amount)) ** 2;
        const end = price * ratio,
          quoteOut = ((price * amount * reserve) / (reserve + amount)).toFixed(
            2,
          );
        const path = (i) =>
          price + (end - price) * (1 - (1 - i / count) ** 1.6);
        return {
          mint,
          poolAddress,
          quoteMethod,
          mode,
          chunkCount,
          durationMinutes,
          partialShareBps,
          before: levels(price),
          after: levels(end),
          percentMoveBps: Math.round((ratio - 1) * 10000),
          quoteOut,
          quoteAsset: "SOL",
          solOut: quoteOut,
          candles: Array.from({ length: count }, (_, i) => ({
            open: value(path(i)),
            close: value(path(i + 1)),
            high: value(path(i) * 1.003),
            low: value(path(i + 1) * 0.997),
            source: "projected",
            t:
              candles.at(-1).t +
              Math.round(
                (mode === "twap" ? (durationMinutes * 60) / count : 300) *
                  (i + 1),
              ),
          })),
        };
      }
      default:
        throw Error("No sample available");
    }
  };
};
