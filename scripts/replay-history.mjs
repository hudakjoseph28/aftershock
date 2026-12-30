#!/usr/bin/env node
/**
 * Builder check: replay public DBC swap history and require exact integer matches.
 * Read-only. Does not send transactions.
 */
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Connection, PublicKey } from "@solana/web3.js";
import { BN, BorshCoder } from "@coral-xyz/anchor";
import bs58 from "bs58";

const require = createRequire(import.meta.url);
const {
  DynamicBondingCurveClient,
  DynamicBondingCurveIdl,
  SwapMode,
  getQuoteReserveFromNextSqrtPrice,
} = require("@meteora-ag/dynamic-bonding-curve-sdk");

const RPCS = [
  process.env.SOLANA_MAINNET_RPC_URL,
  "https://api.mainnet-beta.solana.com",
  "https://api.mainnet.solana.com",
  "https://solana-rpc.publicnode.com",
].filter(Boolean);

const POOL = process.env.REPLAY_POOL || "F7ZRywHp7sAEhRLrjXvuPwVDqwrugoMUAri4nukpSmdc";
const DBC = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
const CACHE_DIR = process.env.REPLAY_CACHE || "/tmp/dbc-replay-cache";
const EVENT_TAG = Buffer.from("e445a52e51cb9a1d", "hex");
const coder = new BorshCoder(DynamicBondingCurveIdl);

function bn(value) {
  if (BN.isBN(value)) return value;
  if (typeof value === "bigint") return new BN(value.toString(10), 10);
  if (typeof value === "number") return new BN(value);
  return new BN(String(value), 10);
}

function dec(value) {
  return bn(value).toString(10);
}

async function connect() {
  let last;
  const connections = [];
  for (const url of RPCS) {
    try {
      const connection = new Connection(url, "confirmed");
      await connection.getGenesisHash();
      connections.push({ connection, url });
    } catch (error) {
      last = error;
    }
  }
  if (!connections.length) throw last;
  const history =
    connections.find((row) => row.url.includes("mainnet-beta")) ?? connections[0];
  return { connection: history.connection, url: history.url, connections };
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry(work, attempts = 6) {
  let last;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await work();
    } catch (error) {
      last = error;
      const text = error instanceof Error ? error.message : String(error);
      if (!/429|503|timeout|fetch failed|Too many/i.test(text) || i === attempts - 1) {
        throw error;
      }
      await sleep(500 * 2 ** i);
    }
  }
  throw last;
}

function decodeEvents(tx) {
  const events = [];
  const keys = tx.transaction.message.getAccountKeys({
    accountKeysFromLookups: tx.meta?.loadedAddresses,
  });
  for (const group of tx.meta?.innerInstructions ?? []) {
    for (const ix of group.instructions) {
      const pid = keys.get(ix.programIdIndex)?.toBase58();
      if (pid !== DBC || !ix.data) continue;
      const raw = Buffer.from(bs58.decode(ix.data));
      if (raw.length < 16 || !raw.subarray(0, 8).equals(EVENT_TAG)) continue;
      const decoded = coder.events.decode(raw.subarray(8).toString("base64"));
      if (decoded) events.push(decoded);
    }
  }
  return events;
}

function clonePool(pool) {
  return {
    ...pool,
    poolState: {
      ...pool.poolState,
      volatilityTracker: { ...pool.poolState.volatilityTracker },
      metrics: pool.poolState.metrics ? { ...pool.poolState.metrics } : pool.poolState.metrics,
    },
  };
}

function feesOnInput(collectFeeMode, tradeDirection) {
  return collectFeeMode === 0 ? tradeDirection === 1 : false;
}

function applySwap(pool, config, event, quote) {
  const state = pool.poolState;
  const oldSqrt = bn(state.sqrtPrice);
  const nextSqrt = bn(quote.nextSqrtPrice);
  state.sqrtPrice = nextSqrt;
  const tradeDirection = event.trade_direction;
  const output = bn(quote.outputAmount);
  const trading = bn(quote.tradingFee);
  const protocol = bn(quote.protocolFee);
  const referral = bn(quote.referralFee);
  const actualOutput = feesOnInput(config.collectFeeMode, tradeDirection)
    ? output
    : output.add(trading).add(protocol).add(referral);
  const actualInput = bn(quote.excludedFeeInputAmount);
  if (tradeDirection === 0) {
    state.baseReserve = bn(state.baseReserve).add(actualInput);
    state.quoteReserve = bn(state.quoteReserve).sub(actualOutput);
  } else {
    state.quoteReserve = bn(state.quoteReserve).add(actualInput);
    state.baseReserve = bn(state.baseReserve).sub(actualOutput);
  }
  if (config.poolFees.dynamicFee.initialized !== 0) {
    const tracker = state.volatilityTracker;
    const binStep = bn(config.poolFees.dynamicFee.binStepU128);
    const delta = deltaBinId(binStep, nextSqrt, bn(tracker.sqrtPriceReference ?? 0));
    let accumulator = bn(tracker.volatilityReference ?? 0).add(delta.muln(10_000));
    const max = config.poolFees.dynamicFee.maxVolatilityAccumulator;
    if (accumulator.gtn(max)) accumulator = new BN(max);
    tracker.volatilityAccumulator = accumulator;
    if (deltaBinId(binStep, oldSqrt, nextSqrt).gtn(0)) {
      tracker.lastUpdateTimestamp = bn(event.current_timestamp);
    }
  }
  state.hasSwap = 1;
}

function deltaBinId(binStep, sqrtA, sqrtB) {
  if (binStep.isZero() || sqrtA.isZero() || sqrtB.isZero()) return new BN(0);
  const upper = sqrtA.gt(sqrtB) ? sqrtA : sqrtB;
  const lower = sqrtA.gt(sqrtB) ? sqrtB : sqrtA;
  const one = new BN(1).ushln(64);
  const ratio = upper.ushln(64).div(lower);
  if (ratio.lt(one)) return new BN(0);
  return ratio.sub(one).div(binStep).muln(2);
}

function prepareSwap(pool, config, timestamp) {
  if (config.poolFees.dynamicFee.initialized === 0) return;
  const tracker = pool.poolState.volatilityTracker;
  const last = bn(tracker.lastUpdateTimestamp ?? 0);
  const now = bn(timestamp);
  const elapsed = now.gt(last) ? now.sub(last) : new BN(0);
  const filter = config.poolFees.dynamicFee.filterPeriod ?? 0;
  const decay = config.poolFees.dynamicFee.decayPeriod ?? 0;
  if (elapsed.gten(filter)) {
    tracker.sqrtPriceReference = bn(pool.poolState.sqrtPrice);
    if (elapsed.ltn(decay)) {
      tracker.volatilityReference = bn(tracker.volatilityAccumulator ?? 0)
        .muln(config.poolFees.dynamicFee.reductionFactor ?? 0)
        .divn(10_000);
    } else {
      tracker.volatilityReference = new BN(0);
    }
  }
}

function compareField(name, expected, actual, mismatches) {
  const left = dec(expected);
  const right = dec(actual);
  if (left !== right) {
    mismatches.push({ field: name, expected: left, simulated: right });
  }
}

function encodeEvent(event) {
  return JSON.parse(
    JSON.stringify(event, (_, value) => {
      if (!value || typeof value !== "object") return value;
      if (
        BN.isBN(value) ||
        value.constructor?.name === "BN" ||
        (typeof value.toArrayLike === "function" && Array.isArray(value.words))
      ) {
        return value.toString(10);
      }
      if (value.constructor?.name === "PublicKey") {
        return value.toString();
      }
      return value;
    }),
  );
}

async function loadCachedTx(connections, signature) {
  const path = `${CACHE_DIR}/${signature}.json`;
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    let tx = null;
    for (const row of connections) {
      try {
        tx = await withRetry(() =>
          row.connection.getTransaction(signature, {
            maxSupportedTransactionVersion: 1,
            commitment: "confirmed",
          }),
        );
      } catch {
        tx = null;
      }
      if (tx) break;
    }
    const packed = tx
      ? {
          err: tx.meta?.err ?? null,
          events: decodeEvents(tx).map(encodeEvent),
        }
      : null;
    if (packed) await writeFile(path, JSON.stringify(packed));
    return packed;
  }
}

async function main() {
  await mkdir(CACHE_DIR, { recursive: true });
  const { connection, url, connections } = await connect();
  const txConnections = [
    ...connections.filter((row) => row.url.includes("publicnode")),
    ...connections.filter((row) => !row.url.includes("publicnode")),
  ];
  const client = new DynamicBondingCurveClient(connection, "confirmed");
  const poolKey = new PublicKey(POOL);
  const livePool = await client.state.getPool(POOL);
  if (!livePool) throw new Error("pool not found");
  const config = await client.state.getPoolConfig(livePool.poolState.config);
  if (!config) throw new Error("config not found");

  const signatures = [];
  let before;
  for (let i = 0; i < 20; i += 1) {
    const page = await withRetry(() =>
      connection.getSignaturesForAddress(poolKey, { limit: 1000, before }),
    );
    if (!page.length) break;
    signatures.push(...page);
    before = page.at(-1)?.signature;
    if (page.length < 1000) break;
  }
  signatures.reverse();

  const swaps = [];
  let initialize = null;
  let missing = 0;
  let failed = 0;
  const concurrency = 6;
  for (let i = 0; i < signatures.length; i += concurrency) {
    const batch = signatures.slice(i, i + concurrency);
    const rows = await Promise.all(
      batch.map(async (row) => {
        if (row.err) return { row, tx: null, failed: true };
        const tx = await loadCachedTx(txConnections, row.signature);
        return { row, tx, failed: false };
      }),
    );
    for (const item of rows) {
      if (item.failed) {
        failed += 1;
        continue;
      }
      if (!item.tx || item.tx.err) {
        if (!item.tx) missing += 1;
        else failed += 1;
        continue;
      }
      const events = item.tx.events ?? [];
      for (const event of events) {
        if (event.data?.pool && event.data.pool !== POOL) continue;
        if (event.name === "EvtInitializePool" || event.name === "EvtInitializePoolWithTransferHook") {
          initialize = { signature: item.row.signature, slot: item.row.slot, event };
        }
        if (
          event.name === "EvtSwap2" ||
          event.name === "EvtSwap2WithTransferHook" ||
          event.name === "EvtSwap3" ||
          event.name === "EvtSwap3WithTransferHook"
        ) {
          swaps.push({
            signature: item.row.signature,
            slot: item.row.slot,
            transactionIndex: item.row.transactionIndex ?? 0,
            event,
          });
        }
      }
    }
    if ((i / concurrency) % 20 === 0) {
      console.error(`fetched ${Math.min(i + concurrency, signatures.length)}/${signatures.length}`);
    }
  }

  const preferred = [];
  const bySig = new Map();
  for (const swap of swaps) {
    const list = bySig.get(swap.signature) ?? [];
    list.push(swap);
    bySig.set(swap.signature, list);
  }
  for (const list of bySig.values()) {
    const swap3 = list.filter((row) => row.event.name.startsWith("EvtSwap3"));
    preferred.push(...(swap3.length ? swap3 : list.filter((row) => row.event.name.startsWith("EvtSwap2"))));
  }
  preferred.sort((a, b) => a.slot - b.slot || a.transactionIndex - b.transactionIndex);

  if (!initialize) {
    console.log(JSON.stringify({
      rpc: url,
      pool: POOL,
      signatures: signatures.length,
      swapsFound: preferred.length,
      matchedExactly: 0,
      compared: 0,
      firstMismatch: null,
      reason: "initialize event missing; history is incomplete",
    }, null, 2));
    process.exit(1);
  }
  if (missing > 0) {
    console.log(JSON.stringify({
      rpc: url,
      pool: POOL,
      signatures: signatures.length,
      missingTransactions: missing,
      matchedExactly: 0,
      compared: 0,
      reason: "history hole: missing transaction",
    }, null, 2));
    process.exit(1);
  }

  const pool = clonePool(livePool);
  pool.poolState.sqrtPrice = bn(config.sqrtStartPrice);
  pool.poolState.quoteReserve = new BN(0);
  // The pool account tracks baseReserve from pre-migration supply.
  // getBaseTokenForSwap is curve inventory and starts about 170M tokens lower.
  pool.poolState.baseReserve = bn(config.preMigrationTokenSupply);
  pool.poolState.hasSwap = 0;
  pool.poolState.activationPoint = bn(initialize.event.data.activation_point);
  pool.poolState.volatilityTracker = {
    lastUpdateTimestamp: new BN(0),
    padding: [0, 0, 0, 0, 0, 0, 0, 0],
    sqrtPriceReference: new BN(0),
    volatilityAccumulator: new BN(0),
    volatilityReference: new BN(0),
  };

  let matchedExactly = 0;
  let compared = 0;
  let firstMismatch = null;
  const activationType = config.activationType;

  for (const swap of preferred) {
    const event = swap.event.data;
    const swap3 = swap.event.name.startsWith("EvtSwap3");
    const swapMode = swap3 ? event.swap_mode : event.swap_parameters.swap_mode;
    const amount0 = swap3
      ? swapMode === SwapMode.ExactOut
        ? bn(event.excluded_transfer_fee_amount_out)
        : bn(event.included_transfer_fee_amount_in)
      : bn(event.swap_parameters.amount_0);
    const currentPoint =
      activationType === 0 ? new BN(swap.slot) : bn(event.current_timestamp);
    prepareSwap(pool, config, event.current_timestamp);
    const firstSwap =
      config.enableFirstSwapWithMinFee === 1 && pool.poolState.hasSwap === 0;
    let quote;
    try {
      quote = client.pool.swapQuote2({
        virtualPool: pool,
        config,
        swapBaseForQuote: event.trade_direction === 0,
        slippageBps: 0,
        hasReferral: Boolean(event.has_referral),
        eligibleForFirstSwapWithMinFee: firstSwap,
        currentPoint,
        swapMode,
        ...(swapMode === SwapMode.ExactOut
          ? { amountOut: amount0 }
          : { amountIn: amount0 }),
      });
    } catch (error) {
      if (!firstMismatch) {
        firstMismatch = {
          signature: swap.signature,
          field: "quote",
          expected: "fill",
          simulated: error instanceof Error ? error.message : String(error),
        };
      }
      break;
    }

    const mismatches = [];
    if (!swap3) {
      compareField("includedFeeInputAmount", event.swap_result.included_fee_input_amount, quote.includedFeeInputAmount, mismatches);
      compareField("excludedFeeInputAmount", event.swap_result.excluded_fee_input_amount, quote.excludedFeeInputAmount, mismatches);
      compareField("amountLeft", event.swap_result.amount_left, quote.amountLeft, mismatches);
      compareField("outputAmount", event.swap_result.output_amount, quote.outputAmount, mismatches);
      compareField("nextSqrtPrice", event.swap_result.next_sqrt_price, quote.nextSqrtPrice, mismatches);
      compareField("tradingFee", event.swap_result.trading_fee, quote.tradingFee, mismatches);
      compareField("protocolFee", event.swap_result.protocol_fee, quote.protocolFee, mismatches);
      compareField("referralFee", event.swap_result.referral_fee, quote.referralFee, mismatches);
    } else {
      compareField("includedTransferFeeAmountIn", event.included_transfer_fee_amount_in, quote.includedTransferFeeAmountIn, mismatches);
      compareField("excludedTransferFeeAmountOut", event.excluded_transfer_fee_amount_out, quote.excludedTransferFeeAmountOut, mismatches);
      compareField("nextSqrtPrice", event.next_sqrt_price, quote.nextSqrtPrice, mismatches);
      compareField("tradingFee", event.trading_fee, quote.tradingFee, mismatches);
      compareField("protocolFee", event.protocol_fee, quote.protocolFee, mismatches);
      compareField("referralFee", event.referral_fee, quote.referralFee, mismatches);
    }

    applySwap(pool, config, event, quote);
    const expectedReserve = swap3 ? event.quote_reserve : event.quote_reserve_amount;
    compareField("quoteReserveAmount", expectedReserve, pool.poolState.quoteReserve, mismatches);
    const fromSqrt = getQuoteReserveFromNextSqrtPrice(bn(quote.nextSqrtPrice), config);
    const reserveMatched = dec(expectedReserve) === dec(pool.poolState.quoteReserve);
    // The event reserve is the oracle. getQuoteReserveFromNextSqrtPrice can
    // land a few lamports off the recorded reserve even when the replayed
    // pool reserve matches the event exactly.
    if (!reserveMatched) {
      compareField("quoteReserveFromSqrt", expectedReserve, fromSqrt, mismatches);
    }

    compared += 1;
    if (mismatches.length === 0) {
      matchedExactly += 1;
    } else if (!firstMismatch) {
      firstMismatch = {
        signature: swap.signature,
        slot: swap.slot,
        event: swap.event.name,
        mismatches,
      };
    }
  }

  const endState = {
    simulatedSqrtPrice: dec(pool.poolState.sqrtPrice),
    liveSqrtPrice: dec(livePool.poolState.sqrtPrice),
    simulatedQuoteReserve: dec(pool.poolState.quoteReserve),
    liveQuoteReserve: dec(livePool.poolState.quoteReserve),
    simulatedBaseReserve: dec(pool.poolState.baseReserve),
    liveBaseReserve: dec(livePool.poolState.baseReserve),
    liveMigrated: livePool.poolState.isMigrated,
  };

  const report = {
    rpc: url,
    pool: POOL,
    signatures: signatures.length,
    failedOrSkipped: failed,
    swapsFound: preferred.length,
    compared,
    matchedExactly,
    firstMismatch,
    endState,
    checkpointMatch:
      endState.simulatedSqrtPrice === endState.liveSqrtPrice &&
      endState.simulatedQuoteReserve === endState.liveQuoteReserve &&
      endState.simulatedBaseReserve === endState.liveBaseReserve,
  };
  console.log(JSON.stringify(report, null, 2));
  if (firstMismatch || matchedExactly !== preferred.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
