import { isContractAddress } from "@/lib/live-token/address";
import { WRAPPED_SOL_MINT } from "@/lib/live-token/constants";
import { loadHolders } from "@/lib/live-token/holders";
import {
  excludedRowsFromInventory,
  sellableHolders,
} from "@/lib/live-token/exclusions";
import type { ExcludedHolder } from "@/lib/live-token/contract";
import { loadSolUsd } from "@/lib/live-token/usd";
import { resolveWhatIfAddress } from "@/lib/what-if/resolve";
import { fail } from "./errors";
import {
  asInt,
  curveBuyLamports,
  exitSlippageBps,
  formatAtoms,
  formatCurveSol,
  LAMPORTS_PER_SOL,
  MAX_SEARCH_LAMPORTS,
  parseUiToAtoms,
  quoteAtomsToSolLamports,
  SEARCH_STEP_LAMPORTS,
  snapLamports,
  solToQuoteAtoms,
} from "./math";
import { loadPoolSimulator, type PoolSimulator } from "./sim";
import { applyTop5Twap, estimateOrganicBuyFlow, type Top5Seller } from "./twap";
import {
  SAFE_SIZE_CONTRACT_VERSION,
  SAFE_SIZE_DISCLAIMER,
  type ParsedSafeSizeRequest,
  type SafeSizeCurvePoint,
  type SafeSizeInputKind,
  type SafeSizeLimitingScenario,
  type SafeSizeRequest,
  type SafeSizeResult,
} from "./types";

interface SizeEval {
  buyLamports: bigint;
  tokensOutAtoms: bigint;
  tokensOut: string;
  exitSlippageNowBps: number;
  exitQuoteOutNow: string;
  exitSlippageAfterTop5TwapBps: number;
  exitQuoteOutAfter: string;
}

function parseRequest(
  body: SafeSizeRequest,
):
  | { ok: true; value: ParsedSafeSizeRequest }
  | { ok: false; error: { code: import("./types").SafeSizeErrorCode; message: string; field?: string } } {
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (!address) {
    return fail("invalid-request", "address is required", "address");
  }
  if (!isContractAddress(address)) {
    return fail("invalid-request", "address is not a Solana address", "address");
  }

  let maxExitSlippageBps = 500;
  if (body.maxExitSlippageBps !== undefined) {
    const parsed = asInt(body.maxExitSlippageBps);
    if (parsed === null || parsed < 1 || parsed > 5000) {
      return fail(
        "invalid-request",
        "maxExitSlippageBps must be an integer from 1 to 5000",
        "maxExitSlippageBps",
      );
    }
    maxExitSlippageBps = parsed;
  }

  let durationMinutes = 10;
  if (body.durationMinutes !== undefined) {
    const parsed = asInt(body.durationMinutes);
    if (parsed === null || parsed < 1 || parsed > 60) {
      return fail(
        "invalid-request",
        "durationMinutes must be an integer from 1 to 60",
        "durationMinutes",
      );
    }
    durationMinutes = parsed;
  }

  let chunkCount = 5;
  if (body.chunkCount !== undefined) {
    const parsed = asInt(body.chunkCount);
    if (parsed === null || parsed < 2 || parsed > 24) {
      return fail(
        "invalid-request",
        "chunkCount must be an integer from 2 to 24",
        "chunkCount",
      );
    }
    chunkCount = parsed;
  }

  let absorbOrganicBuys = false;
  if (body.absorbOrganicBuys !== undefined) {
    if (typeof body.absorbOrganicBuys !== "boolean") {
      return fail(
        "invalid-request",
        "absorbOrganicBuys must be a boolean",
        "absorbOrganicBuys",
      );
    }
    absorbOrganicBuys = body.absorbOrganicBuys;
  }

  let curvePoints = 12;
  if (body.curvePoints !== undefined) {
    const parsed = asInt(body.curvePoints);
    if (parsed === null || parsed < 5 || parsed > 24) {
      return fail(
        "invalid-request",
        "curvePoints must be an integer from 5 to 24",
        "curvePoints",
      );
    }
    curvePoints = parsed;
  }

  const poolAddress =
    typeof body.poolAddress === "string" && body.poolAddress.trim()
      ? body.poolAddress.trim()
      : undefined;
  if (poolAddress && !isContractAddress(poolAddress)) {
    return fail(
      "invalid-request",
      "poolAddress is not a Solana address",
      "poolAddress",
    );
  }

  return {
    ok: true,
    value: {
      address,
      maxExitSlippageBps,
      durationMinutes,
      chunkCount,
      absorbOrganicBuys,
      curvePoints,
      poolAddress,
    },
  };
}

async function loadTop5Sellers(params: {
  market: Parameters<typeof loadHolders>[0];
  decimals: number;
  supplyAtoms: bigint;
}): Promise<{ sellers: Top5Seller[]; excluded: ExcludedHolder[] } | null> {
  const holders = await loadHolders(
    params.market,
    params.decimals,
    params.supplyAtoms,
  );
  if (holders.freshness.status === "unknown" || holders.holders.length === 0) {
    return null;
  }
  const top = sellableHolders(holders.holders).slice(0, 5);
  if (top.length === 0) {
    return null;
  }
  return {
    sellers: top.map((row) => ({
      wallet: row.owner,
      bagAtoms: parseUiToAtoms(row.amount, params.decimals),
    })),
    excluded: holders.excluded ?? excludedRowsFromInventory(holders.inventory),
  };
}

function evaluateSize(params: {
  pool: PoolSimulator;
  buyLamports: bigint;
  buyQuoteAtoms: bigint;
  sellers: Top5Seller[];
  chunkCount: number;
  organicBuyQuoteAtomsPerChunk: bigint;
}): SizeEval | null {
  if (params.buyQuoteAtoms <= BigInt(0) || params.buyLamports <= BigInt(0)) {
    return null;
  }
  const afterBuy = params.pool.clone();
  const bought = afterBuy.buyQuote(params.buyQuoteAtoms);
  if (!bought || bought.amountOutAtoms <= BigInt(0)) {
    return null;
  }

  const nowPool = afterBuy.clone();
  const nowExit = nowPool.sellBase(bought.amountOutAtoms);
  if (!nowExit) {
    return null;
  }
  const nowSlippage = exitSlippageBps({
    tokensInAtoms: bought.amountOutAtoms,
    quoteOutAtoms: nowExit.amountOutAtoms,
    baseDecimals: params.pool.baseDecimals,
    quoteDecimals: params.pool.quoteDecimals,
    preExitPrice: nowExit.priceBefore,
  });

  const twapPool = afterBuy.clone();
  const twapOk = applyTop5Twap({
    pool: twapPool,
    sellers: params.sellers,
    chunkCount: params.chunkCount,
    organicBuyQuoteAtomsPerChunk: params.organicBuyQuoteAtomsPerChunk,
  });
  let afterSlippage = 10_000;
  let afterQuoteOut = "0";
  if (twapOk) {
    const afterExit = twapPool.sellBase(bought.amountOutAtoms);
    if (afterExit) {
      afterSlippage = exitSlippageBps({
        tokensInAtoms: bought.amountOutAtoms,
        quoteOutAtoms: afterExit.amountOutAtoms,
        baseDecimals: params.pool.baseDecimals,
        quoteDecimals: params.pool.quoteDecimals,
        preExitPrice: afterExit.priceBefore,
      });
      afterQuoteOut = formatAtoms(
        afterExit.amountOutAtoms,
        params.pool.quoteDecimals,
      );
    }
  }

  return {
    buyLamports: params.buyLamports,
    tokensOutAtoms: bought.amountOutAtoms,
    tokensOut: formatAtoms(bought.amountOutAtoms, params.pool.baseDecimals),
    exitSlippageNowBps: nowSlippage,
    exitQuoteOutNow: formatAtoms(nowExit.amountOutAtoms, params.pool.quoteDecimals),
    exitSlippageAfterTop5TwapBps: afterSlippage,
    exitQuoteOutAfter: afterQuoteOut,
  };
}

function withinCap(evaled: SizeEval | null, cap: number): boolean {
  if (!evaled) return false;
  return (
    evaled.exitSlippageNowBps <= cap &&
    evaled.exitSlippageAfterTop5TwapBps <= cap
  );
}

function limitingScenario(evaled: SizeEval | null): SafeSizeLimitingScenario {
  if (!evaled) return "after-top-5-twap";
  return evaled.exitSlippageAfterTop5TwapBps >= evaled.exitSlippageNowBps
    ? "after-top-5-twap"
    : "now";
}

export async function runSafeSize(body: SafeSizeRequest): Promise<SafeSizeResult> {
  const parsed = parseRequest(body ?? {});
  if (!parsed.ok) return parsed;
  const req = parsed.value;

  let resolved = await resolveWhatIfAddress(req.address, req.poolAddress);
  if (!resolved.ok && resolved.error.code === "no-pool") {
    resolved = await resolveWhatIfAddress(req.address, req.poolAddress);
  }
  if (!resolved.ok) {
    const code =
      resolved.error.code === "unknown-mint"
        ? "unknown-address"
        : resolved.error.code;
    if (
      code === "invalid-request" ||
      code === "unknown-address" ||
      code === "no-pool"
    ) {
      return fail(code, resolved.error.message, resolved.error.field ?? "address");
    }
    return fail(
      "unknown-address",
      resolved.error.message || "Address is not a Solana mint or pool.",
      "address",
    );
  }

  const market = resolved.value;
  if (!market.liveMarket) {
    return fail("no-pool", "No pool or bonding curve found for this mint.", "address");
  }

  const top5 = await loadTop5Sellers({
    market: market.liveMarket,
    decimals: market.decimals,
    supplyAtoms: market.supplyAtoms,
  });
  if (!top5) {
    return fail(
      "holders-unavailable",
      "Safe-size top-5 path needs a holder snapshot.",
      "address",
    );
  }
  const sellers = top5.sellers;
  const excluded = top5.excluded;

  const pool = await loadPoolSimulator({
    market: market.liveMarket,
    poolAddress: market.primaryPool.poolAddress,
    dex: market.primaryPool.dex,
    quoteMint: market.primaryPool.quoteMint,
    baseReserveUi: market.primaryPool.baseReserveUi,
    quoteReserveUi: market.primaryPool.quoteReserveUi,
    decimals: market.decimals,
  });
  if (!pool) {
    return fail(
      "quote-failure",
      "Aggregator quote failed and constant-product fallback could not be computed.",
      "address",
    );
  }

  const solUsd = await loadSolUsd();
  const organic = await estimateOrganicBuyFlow({
    market: market.liveMarket,
    absorbOrganicBuys: req.absorbOrganicBuys,
    durationMinutes: req.durationMinutes,
    chunkCount: req.chunkCount,
    quoteDecimals: pool.quoteDecimals,
  });

  const quoteReserveLamports = quoteAtomsToSolLamports({
    quoteAtoms: pool.quoteReserveAtoms,
    quoteMint: pool.quoteMint,
    quoteDecimals: pool.quoteDecimals,
    solMint: WRAPPED_SOL_MINT,
    solUsd,
  });
  if (quoteReserveLamports === null) {
    return fail(
      "quote-failure",
      "SOL price is required to size a buy against this quote asset.",
      "address",
    );
  }

  const evalAt = (buyLamports: bigint): SizeEval | null => {
    const buyQuoteAtoms = solToQuoteAtoms({
      buyLamports,
      quoteMint: pool.quoteMint,
      quoteDecimals: pool.quoteDecimals,
      solMint: WRAPPED_SOL_MINT,
      solUsd,
    });
    if (buyQuoteAtoms === null) return null;
    return evaluateSize({
      pool,
      buyLamports,
      buyQuoteAtoms,
      sellers,
      chunkCount: req.chunkCount,
      organicBuyQuoteAtomsPerChunk: organic.buyQuoteAtomsPerChunk,
    });
  };

  let upper = snapLamports(
    quoteReserveLamports > LAMPORTS_PER_SOL
      ? quoteReserveLamports / BigInt(2)
      : LAMPORTS_PER_SOL,
  );
  if (upper < SEARCH_STEP_LAMPORTS) upper = SEARCH_STEP_LAMPORTS;
  if (upper > MAX_SEARCH_LAMPORTS) upper = MAX_SEARCH_LAMPORTS;

  const minEval = evalAt(SEARCH_STEP_LAMPORTS);
  if (!minEval && !evalAt(LAMPORTS_PER_SOL / BigInt(100))) {
    const probe = evalAt(LAMPORTS_PER_SOL);
    if (!probe) {
      return fail(
        "quote-failure",
        "Aggregator quote failed and constant-product fallback could not be computed.",
        "address",
      );
    }
  }

  while (upper < MAX_SEARCH_LAMPORTS && withinCap(evalAt(upper), req.maxExitSlippageBps)) {
    const next = upper * BigInt(2);
    upper = next > MAX_SEARCH_LAMPORTS ? MAX_SEARCH_LAMPORTS : next;
  }

  let maxBuyLamports = BigInt(0);
  if (withinCap(evalAt(SEARCH_STEP_LAMPORTS), req.maxExitSlippageBps)) {
    let lo = SEARCH_STEP_LAMPORTS;
    let hi = upper;
    while (lo + SEARCH_STEP_LAMPORTS <= hi) {
      const mid = snapLamports(lo + (hi - lo) / BigInt(2));
      if (mid <= lo) break;
      if (withinCap(evalAt(mid), req.maxExitSlippageBps)) {
        lo = mid;
      } else {
        hi = mid - SEARCH_STEP_LAMPORTS;
      }
    }
    maxBuyLamports = lo;
  }

  const reportLamports =
    maxBuyLamports > BigInt(0) ? maxBuyLamports : SEARCH_STEP_LAMPORTS;
  const reportEval = evalAt(reportLamports);
  if (!reportEval) {
    return fail(
      "quote-failure",
      "Aggregator quote failed and constant-product fallback could not be computed.",
      "address",
    );
  }

  const curveSizes = curveBuyLamports({
    curvePoints: req.curvePoints,
    maxBuyLamports,
    upperLamports: upper,
  });
  const curve: SafeSizeCurvePoint[] = [];
  for (const size of curveSizes) {
    const point = evalAt(size);
    if (!point) continue;
    curve.push({
      buySol: formatCurveSol(size),
      exitSlippageNowBps: point.exitSlippageNowBps,
      exitSlippageAfterTop5TwapBps: point.exitSlippageAfterTop5TwapBps,
    });
  }
  if (curve.length === 0) {
    return fail(
      "quote-failure",
      "Aggregator quote failed and constant-product fallback could not be computed.",
      "address",
    );
  }

  const zeroEval: SizeEval = {
    buyLamports: BigInt(0),
    tokensOutAtoms: BigInt(0),
    tokensOut: "0",
    exitSlippageNowBps: reportEval.exitSlippageNowBps,
    exitQuoteOutNow: "0",
    exitSlippageAfterTop5TwapBps: reportEval.exitSlippageAfterTop5TwapBps,
    exitQuoteOutAfter: "0",
  };
  const chosen = maxBuyLamports > BigInt(0) ? reportEval : zeroEval;
  const limiter = limitingScenario(
    maxBuyLamports > BigInt(0) ? reportEval : minEval ?? reportEval,
  );

  return {
    ok: true,
    value: {
      engine: {
        contractVersion: SAFE_SIZE_CONTRACT_VERSION,
        quoteKind: pool.quoteMethod,
        disclaimer: SAFE_SIZE_DISCLAIMER,
        fakeMoney: true,
        wallet: false,
        transactions: false,
        ...(solUsd ? { solUsd } : {}),
      },
      mint: market.mint,
      inputKind: market.inputKind as SafeSizeInputKind,
      poolAddress: market.primaryPool.poolAddress,
      quoteMethod: pool.quoteMethod,
      maxExitSlippageBps: req.maxExitSlippageBps,
      maxBuySol: maxBuyLamports > BigInt(0) ? formatCurveSol(maxBuyLamports) : "0",
      limitingScenario: limiter,
      now: {
        buySol: maxBuyLamports > BigInt(0) ? formatCurveSol(maxBuyLamports) : "0",
        tokensOut: chosen.tokensOut,
        exitSlippageBps: chosen.exitSlippageNowBps,
        exitQuoteOut: chosen.exitQuoteOutNow,
      },
      afterTop5Twap: {
        buySol: maxBuyLamports > BigInt(0) ? formatCurveSol(maxBuyLamports) : "0",
        tokensOut: chosen.tokensOut,
        exitSlippageBps: chosen.exitSlippageAfterTop5TwapBps,
        exitQuoteOut: chosen.exitQuoteOutAfter,
        durationMinutes: req.durationMinutes,
        chunkCount: req.chunkCount,
        absorbOrganicBuys: req.absorbOrganicBuys,
        sellers: sellers.map((seller) => seller.wallet),
      },
      curve,
      excluded,
    },
  };
}

export function safeSizeHttpStatus(result: SafeSizeResult): number {
  if (result.ok) return 200;
  if (result.error.code === "quote-failure") return 502;
  return 400;
}

export { parseRequest as parseSafeSizeRequest };
