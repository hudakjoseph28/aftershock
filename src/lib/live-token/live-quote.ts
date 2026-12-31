import type {
  DrydockResult,
  QuoteTradeRequest,
  QuoteTradeResponse,
} from "./contract";
import { atomsToUi } from "./amounts";
import { LIVE_TOKEN_ENGINE } from "./engine";
import { fail, ok } from "./errors";
import { resolveLiveAddress } from "./resolve";
import { loadPoolState } from "./pool";
import {
  aggregatorBuy,
  aggregatorSell,
  constantProductBuy,
  constantProductSell,
} from "./amm-quote";
import { PUMPFUN_FEE_BPS } from "./pumpfun";
import { USDC_MINT, WRAPPED_SOL_MINT } from "./constants";

function expandExponent(value: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(value);
  if (!m) return value;
  const [, sign, int, frac = "", expText] = m;
  const exp = Number(expText);
  const digits = int + frac;
  const point = int.length + exp;
  let out: string;
  if (point <= 0) out = "0." + "0".repeat(-point) + digits;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = digits.slice(0, point) + "." + digits.slice(point);
  return sign + out;
}

function uiToAtoms(amount: string, decimals: number): bigint {
  // Tiny reserves can arrive in exponent form ("1e-9"); expand before parsing.
  const [whole, frac = ""] = expandExponent(String(amount ?? "").trim()).split(".");
  return (
    BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) +
    BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0")
  );
}

function quoteAsset(mint: string): string {
  if (mint === WRAPPED_SOL_MINT) return "SOL";
  if (mint === USDC_MINT) return "USDC";
  return mint;
}

export async function quoteGenericLive(
  req: QuoteTradeRequest,
): Promise<DrydockResult<QuoteTradeResponse> | null> {
  if (req.mode !== "live" || !req.liveAddress) {
    return null;
  }
  const resolved = await resolveLiveAddress(req.liveAddress);
  if (!resolved.ok) {
    return resolved;
  }
  const market = resolved.value;
  if (market.activeVenue === "dbc" || market.activeVenue === "damm-v2") {
    return null;
  }

  let loaded;
  try {
    loaded = await loadPoolState(market);
  } catch (error) {
    return fail(
      "no-pool",
      error instanceof Error ? error.message : "Pool state could not be read.",
      "liveAddress",
    );
  }

  const side = req.side;
  let amountInAtoms: bigint;
  if (side === "buy") {
    if (!req.amountQuote) {
      return fail("invalid-request", "amountQuote is required", "amountQuote");
    }
    amountInAtoms = uiToAtoms(req.amountQuote, loaded.quoteDecimals);
  } else {
    if (!req.amountBase) {
      return fail("invalid-request", "amountBase is required", "amountBase");
    }
    amountInAtoms = uiToAtoms(req.amountBase, loaded.decimals);
  }

  const feeBps = market.activeVenue === "pumpfun-curve" ? PUMPFUN_FEE_BPS : 25;
  const baseReserveAtoms = uiToAtoms(loaded.pool.baseReserve, loaded.decimals);
  const quoteReserveAtoms = uiToAtoms(
    loaded.pool.quoteReserve,
    loaded.quoteDecimals,
  );

  let fillQuoteMint = loaded.pool.quoteMint;
  let fillQuoteDecimals = loaded.quoteDecimals;
  let aggregator =
    side === "sell"
      ? await aggregatorSell({
          mint: market.mint,
          quoteMint: loaded.pool.quoteMint,
          amountInAtoms,
          quoteDecimals: loaded.quoteDecimals,
          spotPrice: loaded.pool.price,
        })
      : await aggregatorBuy({
          mint: market.mint,
          quoteMint: loaded.pool.quoteMint,
          amountInAtoms,
          spotPrice: loaded.pool.price,
        });
  if (!aggregator && loaded.pool.quoteMint !== WRAPPED_SOL_MINT) {
    aggregator =
      side === "sell"
        ? await aggregatorSell({
            mint: market.mint,
            quoteMint: WRAPPED_SOL_MINT,
            amountInAtoms,
            quoteDecimals: 9,
            spotPrice: loaded.pool.price,
          })
        : await aggregatorBuy({
            mint: market.mint,
            quoteMint: WRAPPED_SOL_MINT,
            amountInAtoms,
            spotPrice: loaded.pool.price,
          });
    if (aggregator) {
      fillQuoteMint = WRAPPED_SOL_MINT;
      fillQuoteDecimals = 9;
    }
  }

  const fallback =
    side === "sell"
      ? constantProductSell({
          amountInAtoms,
          baseReserveAtoms,
          quoteReserveAtoms,
          baseDecimals: loaded.decimals,
          quoteDecimals: loaded.quoteDecimals,
          feeBps,
          quoteMint: loaded.pool.quoteMint,
        })
      : constantProductBuy({
          amountInAtoms,
          baseReserveAtoms,
          quoteReserveAtoms,
          baseDecimals: loaded.decimals,
          quoteDecimals: loaded.quoteDecimals,
          feeBps,
          quoteMint: loaded.pool.quoteMint,
        });

  const fill = aggregator ?? fallback;
  if (!fill) {
    return fail(
      "quote-failure",
      "Aggregator quote failed and constant-product fallback could not be computed.",
      "liveAddress",
    );
  }

  const amountIn =
    side === "buy"
      ? atomsToUi(fill.amountInAtoms, fillQuoteDecimals)
      : atomsToUi(fill.amountInAtoms, loaded.decimals);
  const amountOut =
    side === "buy"
      ? atomsToUi(fill.amountOutAtoms, loaded.decimals)
      : atomsToUi(fill.amountOutAtoms, fillQuoteDecimals);

  return ok({
    engine: {
      ...LIVE_TOKEN_ENGINE,
      quoteKind: fill.quoteMethod,
    },
    mint: market.mint,
    inputKind: market.inputKind,
    quoteMethod: fill.quoteMethod,
    side,
    amountIn,
    amountOut,
    amountOutAsset: side === "sell" ? quoteAsset(fillQuoteMint) : market.mint,
    feeQuote: atomsToUi(fill.feeAtoms, fillQuoteDecimals),
    feeBps: fill.feeBps,
    priceImpact: {
      priceBefore: fill.priceBefore,
      priceAfter: fill.priceAfter,
      impactBps: fill.impactBps,
      quoteDelta: side === "sell" ? amountOut : amountIn,
      baseDelta: side === "sell" ? amountIn : amountOut,
    },
    poolAfter: loaded.pool,
  });
}
