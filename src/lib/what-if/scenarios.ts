import { atomsToUi } from "@/lib/live-token/amounts";
import { WRAPPED_SOL_MINT } from "@/lib/live-token/constants";
import { loadSolUsd, quoteUsdPrice } from "@/lib/live-token/usd";
import { withDeadline } from "@/lib/engine/deadline";
import { fail } from "./errors";
import {
  formatAtoms,
  marketCapQuote,
  marketCapUsd,
  parseUiToAtoms,
  percentMoveBps,
  projectCandles,
  projectTwapCandles,
  shareOfBag,
  splitSoldAtoms,
  supplyShareBps,
} from "./math";
import { estimateOrganicBuys } from "./organic";
import {
  quoteAtomsToUi,
  quoteWhatIfSell,
  simulateSequentialSells,
  type SellQuote,
} from "./quote";
import {
  WHAT_IF_CONTRACT_VERSION,
  WHAT_IF_DISCLAIMER,
  type WhatIfCandle,
  type WhatIfCandlePaths,
  type WhatIfChunk,
  type WhatIfMode,
  type WhatIfPreset,
  type WhatIfResult,
  type WhatIfSeller,
  type WhatIfExcluded,
  type ResolvedWhatIfMarket,
} from "./types";

export interface ScenarioSellerBag {
  wallet: string;
  bagAtoms: bigint;
  bagUi: string;
}

export interface ScenarioParams {
  market: ResolvedWhatIfMarket;
  preset: WhatIfPreset | null;
  mode: WhatIfMode;
  shareSoldBps: number;
  partialShareBps: number;
  durationMinutes: number;
  chunkCount: number;
  absorbOrganicBuys: boolean;
  organicBuyLookbackSeconds: number;
  candleCount: number;
  bags: ScenarioSellerBag[];
  sellers: WhatIfSeller[];
  excluded: WhatIfExcluded[];
}

function sellersForShare(
  bags: ScenarioSellerBag[],
  shareBps: number,
  decimals: number,
  supplyAtoms: bigint,
  labels: WhatIfSeller[],
): { sellers: WhatIfSeller[]; soldAtoms: bigint } {
  const byWallet = new Map(labels.map((row) => [row.wallet, row]));
  const sellers: WhatIfSeller[] = [];
  let soldAtoms = BigInt(0);
  for (const row of bags) {
    const sold = shareOfBag(row.bagAtoms, shareBps);
    soldAtoms += sold;
    const labeled = byWallet.get(row.wallet);
    sellers.push({
      wallet: row.wallet,
      bag: row.bagUi,
      soldAmount: formatAtoms(sold, decimals),
      soldShareOfSupplyBps: supplyShareBps(sold, supplyAtoms),
      label: labeled?.label ?? null,
      exclusionKind: labeled?.exclusionKind ?? null,
      excludedFromSellImpact: labeled?.excludedFromSellImpact ?? false,
    });
  }
  return { sellers, soldAtoms };
}

async function marketSides(
  market: ResolvedWhatIfMarket,
  quote: { priceBefore: string; priceAfter: string; quoteMint: string },
) {
  const supplyUi = atomsToUi(market.supplyAtoms, market.decimals);
  const beforeCap = marketCapQuote(quote.priceBefore, supplyUi);
  const afterCap = marketCapQuote(quote.priceAfter, supplyUi);
  const solUsd = await loadSolUsd();
  const quoteUsd = quoteUsdPrice(quote.quoteMint, solUsd);
  return {
    solUsd,
    before: {
      priceQuote: quote.priceBefore,
      marketCapQuote: beforeCap,
      marketCapUsd: marketCapUsd(beforeCap, quoteUsd),
    },
    after: {
      priceQuote: quote.priceAfter,
      marketCapQuote: afterCap,
      marketCapUsd: marketCapUsd(afterCap, quoteUsd),
    },
    percentMoveBps: percentMoveBps(beforeCap, afterCap),
  };
}

function instantCandles(
  quote: SellQuote,
  candleCount: number,
  startUnix: number,
): WhatIfCandle[] {
  return projectCandles({
    priceBefore: quote.priceBefore,
    priceAfter: quote.priceAfter,
    quoteOut: formatAtoms(quote.amountOutAtoms, quote.quoteDecimals),
    candleCount,
    startUnix,
  });
}

async function twapPath(params: {
  market: ResolvedWhatIfMarket;
  soldAtoms: bigint;
  durationMinutes: number;
  chunkCount: number;
  absorbOrganicBuys: boolean;
  organicBuyLookbackSeconds: number;
  candleCount: number;
  startUnix: number;
}): Promise<
  | {
      ok: true;
      quoteMethod: SellQuote["quoteMethod"];
      quoteMint: string;
      quoteAsset: string;
      quoteDecimals: number;
      priceBefore: string;
      priceAfter: string;
      amountOutAtoms: bigint;
      chunks: WhatIfChunk[];
      candles: WhatIfCandle[];
      organic: Awaited<ReturnType<typeof estimateOrganicBuys>>;
    }
  | { ok: false }
> {
  const header = await quoteWhatIfSell(params.market, params.soldAtoms);
  if (!header) return { ok: false };
  const organic = (await withDeadline(estimateOrganicBuys({
    market: params.market.liveMarket,
    lookbackSeconds: params.organicBuyLookbackSeconds,
    durationMinutes: params.durationMinutes,
    chunkCount: params.chunkCount,
    quoteAsset: header.quoteAsset,
    absorb: params.absorbOrganicBuys,
  }), 1_500, null)) ?? {
    absorption: {
      status: "unknown" as const,
      lookbackSeconds: params.organicBuyLookbackSeconds,
      buyQuotePerMinute: "0",
      quoteAsset: header.quoteAsset,
    },
    buyQuotePerMinute: 0,
    buyQuotePerChunk: 0,
  };
  const chunkAtoms = splitSoldAtoms(params.soldAtoms, params.chunkCount);
  const simulated = await simulateSequentialSells(
    params.market,
    chunkAtoms,
    organic.buyQuotePerChunk,
  );
  if (!simulated) return { ok: false };
  const interval = Math.max(
    1,
    Math.floor((params.durationMinutes * 60) / params.chunkCount),
  );
  const chunks: WhatIfChunk[] = simulated.chunks.map((chunk, index) => ({
    index: index + 1,
    t: params.startUnix + index * interval,
    soldAmount: formatAtoms(chunk.soldAtoms, params.market.decimals),
    quoteOut: quoteAtomsToUi(chunk.quoteOutAtoms, simulated.quoteDecimals),
    organicBuyQuote: quoteAtomsToUi(
      chunk.organicBuyQuoteAtoms,
      simulated.quoteDecimals,
    ),
    priceAfter: chunk.priceAfter,
  }));
  const candles = projectTwapCandles({
    priceBefore: simulated.priceBefore,
    chunkPrices: simulated.chunks.map((chunk) => chunk.priceAfter),
    chunkVolumes: simulated.chunks.map((chunk) =>
      quoteAtomsToUi(chunk.quoteOutAtoms, simulated.quoteDecimals),
    ),
    candleCount: params.candleCount,
    startUnix: params.startUnix,
    durationMinutes: params.durationMinutes,
  });
  return {
    ok: true,
    quoteMethod: simulated.quoteMethod,
    quoteMint: simulated.quoteMint,
    quoteAsset: simulated.quoteAsset,
    quoteDecimals: simulated.quoteDecimals,
    priceBefore: simulated.priceBefore,
    priceAfter: simulated.priceAfter,
    amountOutAtoms: simulated.amountOutAtoms,
    chunks,
    candles,
    organic,
  };
}

export async function runWhatIfScenario(
  params: ScenarioParams,
): Promise<WhatIfResult> {
  const { market } = params;
  const now = Math.floor(Date.now() / 1000);
  const activeShare =
    params.mode === "partial" ? params.partialShareBps : params.shareSoldBps;
  const fullShare = params.mode === "partial" ? 10_000 : params.shareSoldBps;
  const comparisonPartialShare =
    params.mode === "partial"
      ? params.partialShareBps
      : Math.max(1, Math.floor((fullShare * 2500) / 10_000));

  const active = sellersForShare(
    params.bags,
    activeShare,
    market.decimals,
    market.supplyAtoms,
    params.sellers,
  );
  if (active.soldAtoms <= BigInt(0)) {
    return fail(
      "invalid-request",
      "Selected wallets have no sellable balance.",
      params.preset ? "preset" : "wallets",
    );
  }

  const full = sellersForShare(
    params.bags,
    fullShare,
    market.decimals,
    market.supplyAtoms,
    params.sellers,
  );
  const partialBags = sellersForShare(
    params.bags,
    comparisonPartialShare,
    market.decimals,
    market.supplyAtoms,
    params.sellers,
  );

  const partialQuote = await quoteWhatIfSell(
    market,
    partialBags.soldAtoms > BigInt(0) ? partialBags.soldAtoms : active.soldAtoms,
  );
  let comparisonSoldAtoms = full.soldAtoms;
  let instantQuote = await quoteWhatIfSell(market, comparisonSoldAtoms);
  if (!instantQuote) {
    comparisonSoldAtoms = active.soldAtoms;
    instantQuote = await quoteWhatIfSell(market, comparisonSoldAtoms);
  }
  if (!instantQuote || !partialQuote) {
    return fail(
      "quote-failure",
      "Aggregator quote failed and constant-product fallback could not be computed.",
      "address",
    );
  }

  const twap = await twapPath({
    market,
    soldAtoms: comparisonSoldAtoms,
    durationMinutes: params.durationMinutes,
    chunkCount: params.chunkCount,
    absorbOrganicBuys: params.absorbOrganicBuys,
    organicBuyLookbackSeconds: params.organicBuyLookbackSeconds,
    candleCount: params.candleCount,
    startUnix: now,
  });
  if (!twap.ok) {
    return fail(
      "quote-failure",
      "Aggregator quote failed and constant-product fallback could not be computed.",
      "address",
    );
  }

  const candlePaths: WhatIfCandlePaths = {
    instant: instantCandles(instantQuote, params.candleCount, now),
    twap: twap.candles,
    partial: instantCandles(partialQuote, params.candleCount, now),
  };

  if (params.mode === "twap") {
    const sides = await marketSides(market, {
      priceBefore: twap.priceBefore,
      priceAfter: twap.priceAfter,
      quoteMint: twap.quoteMint,
    });
    const quoteOut = formatAtoms(twap.amountOutAtoms, twap.quoteDecimals);
    return {
      ok: true,
      value: {
        engine: {
          contractVersion: WHAT_IF_CONTRACT_VERSION,
          quoteKind: twap.quoteMethod,
          disclaimer: WHAT_IF_DISCLAIMER,
          fakeMoney: true,
          wallet: false,
          transactions: false,
          ...(sides.solUsd ? { solUsd: sides.solUsd } : {}),
        },
        mint: market.mint,
        inputKind: market.inputKind,
        poolAddress: market.primaryPool.poolAddress,
        quoteMethod: twap.quoteMethod,
        preset: params.preset,
        shareSoldBps: params.shareSoldBps,
        mode: "twap",
        durationMinutes: params.durationMinutes,
        chunkCount: params.chunkCount,
        absorbOrganicBuys: params.absorbOrganicBuys,
        sellers: active.sellers,
        excluded: params.excluded,
        chunks: twap.chunks,
        organicBuyAbsorption: twap.organic.absorption,
        before: sides.before,
        after: sides.after,
        percentMoveBps: sides.percentMoveBps,
        solOut: twap.quoteMint === WRAPPED_SOL_MINT ? quoteOut : null,
        quoteOut,
        quoteAsset: twap.quoteAsset,
        candles: twap.candles,
        candlePaths,
      },
    };
  }

  const activeQuote =
    params.mode === "partial" ? partialQuote : instantQuote;
  const sides = await marketSides(market, activeQuote);
  const quoteOut = formatAtoms(
    activeQuote.amountOutAtoms,
    activeQuote.quoteDecimals,
  );
  return {
    ok: true,
    value: {
      engine: {
        contractVersion: WHAT_IF_CONTRACT_VERSION,
        quoteKind: activeQuote.quoteMethod,
        disclaimer: WHAT_IF_DISCLAIMER,
        fakeMoney: true,
        wallet: false,
        transactions: false,
        ...(sides.solUsd ? { solUsd: sides.solUsd } : {}),
      },
      mint: market.mint,
      inputKind: market.inputKind,
      poolAddress: market.primaryPool.poolAddress,
      quoteMethod: activeQuote.quoteMethod,
      preset: params.preset,
      shareSoldBps: activeShare,
      mode: params.mode,
      ...(params.mode === "partial"
        ? { partialShareBps: params.partialShareBps }
        : {}),
      sellers: active.sellers,
      excluded: params.excluded,
      before: sides.before,
      after: sides.after,
      percentMoveBps: sides.percentMoveBps,
      solOut: activeQuote.quoteMint === WRAPPED_SOL_MINT ? quoteOut : null,
      quoteOut,
      quoteAsset: activeQuote.quoteAsset,
      candles:
        params.mode === "partial"
          ? candlePaths.partial
          : instantCandles(activeQuote, params.candleCount, now),
      candlePaths,
    },
  };
}

export function bagsFromSellers(
  sellers: WhatIfSeller[],
  decimals: number,
): ScenarioSellerBag[] {
  return sellers.map((seller) => ({
    wallet: seller.wallet,
    bagAtoms: parseUiToAtoms(seller.bag, decimals),
    bagUi: seller.bag,
  }));
}
