import type {
  CompareExitPathsRequest,
  CompareExitPathsResponse,
  DrydockEngine,
  DrydockResult,
  EngineErrorCode,
  ExitPathSummary,
  GetEngineInfoRequest,
  GetEngineInfoResponse,
  HolderGroup,
  ImpactPreviewRequest,
  ImpactPreviewResponse,
  ImpactPreviewRow,
  LaunchConfig,
  ListPresetsRequest,
  ListPresetsResponse,
  LiveTokenSnapshot,
  LiveTokenSubscription,
  LoadLiveTokenRequest,
  LoadLiveTokenResponse,
  PollLiveTokenRequest,
  PollLiveTokenResponse,
  QuoteTradeRequest,
  QuoteTradeResponse,
  RunScenarioRequest,
  RunScenarioResponse,
  Scenario,
  SubscribeLiveTokenRequest,
} from "./contract";
import { formatUiAmount, parseUiAmount } from "./amounts";
import { cachedLive, loadLiveSession, pollLiveDisplay, subscribeLiveDisplay } from "./live";
import { loadSolUsd } from "@/lib/live-token/usd";
import { LIVE_TOKEN_ENGINE } from "@/lib/live-token/engine";
import { quoteGenericLive } from "@/lib/live-token/live-quote";
import { resolveLiveAddress } from "@/lib/live-token/resolve";
import { LAUNCH_PRESETS } from "./presets";
import { engineMeta, errorMessage, fail, ok } from "./result";
import { runScenarioSession } from "./scenario";
import {
  advanceClock,
  chartPoint,
  cloneHolders,
  cloneSession,
  createDesignSession,
  currentPrice,
  executeOffChart,
  executeTrade,
  seedDesignCurveFromHolders,
  toPoolState,
  type SimSession,
} from "./session";

function codedError(error: unknown): {
  code: EngineErrorCode;
  message: string;
  field?: string;
} {
  const message = errorMessage(error);
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: string }).code)
      : "";
  if (
    code === "invalid-request" ||
    code === "unknown-preset" ||
    code === "unknown-mint" ||
    code === "unknown-address" ||
    code === "no-pool" ||
    code === "quote-failure" ||
    code === "holders-unavailable" ||
    code === "not-dbc" ||
    code === "unsupported-trigger" ||
    code === "step-limit" ||
    code === "insufficient-balance" ||
    code === "curve-complete"
  ) {
    return { code, message };
  }
  if (message.includes("insufficient-balance")) {
    return { code: "insufficient-balance", message: "insufficient balance" };
  }
  if (/completed|curve complete/i.test(message)) {
    return { code: "curve-complete", message };
  }
  if (/liquidity|insufficient/i.test(message)) {
    return { code: "quote-failure", message };
  }
  return { code: "invalid-request", message };
}

function requireLaunch(launch: LaunchConfig | undefined): LaunchConfig {
  if (!launch) {
    throw Object.assign(new Error("launch is required in design mode"), {
      code: "invalid-request",
      field: "launch",
    });
  }
  if (
    !launch.feeSchedule ||
    !launch.curve ||
    !launch.sqrtStartPrice ||
    !launch.migrationQuoteThreshold
  ) {
    throw Object.assign(new Error("design mode needs a full LaunchConfig"), {
      code: "invalid-request",
      field: "launch",
    });
  }
  return launch;
}

// Compared paths must start from the same snapshot. Concurrent cold requests
// (e.g. on a different worker from /live/load) share one mainnet read.
const pendingSnapshots = new Map<string, ReturnType<typeof loadLiveSession>>();

function scenarioSnapshot(address: string, clock?: number) {
  if (clock === undefined) return loadLiveSession(address);
  const cached = cachedLive(address);
  if (cached && cached.snapshot.fetchedAtUnix === clock) return cached;
  const pending = pendingSnapshots.get(address);
  if (pending) return pending;
  const request = loadLiveSession(address).finally(() => pendingSnapshots.delete(address));
  pendingSnapshots.set(address, request);
  return request;
}

async function sessionForMode(
  params: {
    mode: "design" | "live";
    launch?: LaunchConfig;
    liveAddress?: string;
    holderGroups?: HolderGroup[];
    clockStartUnix?: number;
    steps?: Scenario["steps"];
  },
): Promise<SimSession> {
  let session: SimSession;
  if (params.mode === "design") {
    const launch = requireLaunch(params.launch);
    session = createDesignSession(
      launch,
      params.holderGroups ?? [],
      params.clockStartUnix,
    );
    seedDesignCurveFromHolders(session);
  } else {
    if (!params.liveAddress) {
      throw Object.assign(new Error("liveAddress is required in live mode"), {
        code: "invalid-request",
        field: "liveAddress",
      });
    }
    const live = await scenarioSnapshot(params.liveAddress, params.clockStartUnix);
    session = cloneSession(live.session);
    if (params.holderGroups && params.holderGroups.length > 0) {
      session.holders = cloneHolders(params.holderGroups);
    }
  }
  if (params.steps && params.steps.length > 0) {
    const replayed = runScenarioSession(session, {
      mode: params.mode,
      launch: params.launch,
      liveAddress: params.liveAddress,
      holderGroups: session.holders,
      steps: params.steps,
    });
    return replayed.session;
  }
  return session;
}

function ensureGroup(
  session: SimSession,
  id: string,
  label = id,
): HolderGroup {
  let group = session.holders.find((item) => item.id === id);
  if (!group) {
    group = {
      id,
      kind: "custom",
      label,
      tokenAmount: "0",
      supplyShareBps: 0,
      walletCount: 1,
      isPoolInventory: false,
    };
    session.holders.push(group);
  }
  return group;
}

function quoteActor(session: SimSession, side: "buy" | "sell"): string {
  const id = "quote-actor";
  const group = ensureGroup(session, id, "Quote actor");
  if (side === "sell") {
    group.tokenAmount = formatUiAmount(
      session.totalSupplyAtoms,
      session.baseDecimals,
    );
  }
  return id;
}

export class DbcDrydockEngine implements DrydockEngine {
  async getEngineInfo(
    req?: GetEngineInfoRequest,
  ): Promise<DrydockResult<GetEngineInfoResponse>> {
    void req;
    const solUsd = await loadSolUsd();
    return ok({
      engine: { ...LIVE_TOKEN_ENGINE, solUsd },
      capabilities: {
        anySolanaMintOrPair: true,
        heliusConfigured: Boolean(process.env.HELIUS_API_KEY?.trim()),
        corsChromeExtension: true,
        corsHostedSite: true,
        whatIfModes: ["instant", "twap", "partial"],
        nonSellerExclusions: true,
        sellLikelihood: true,
        safeSize: true,
        sellAlertStream: true,
        health: true,
        rateLimit: true,
        configEnvOnly: true,
      },
    });
  }

  async listPresets(
    req?: ListPresetsRequest,
  ): Promise<DrydockResult<ListPresetsResponse>> {
    const presets = req?.role
      ? LAUNCH_PRESETS.filter((preset) => preset.role === req.role)
      : LAUNCH_PRESETS;
    const solUsd = await loadSolUsd();
    return ok({ engine: { ...engineMeta(), solUsd }, presets });
  }

  async quoteTrade(
    req: QuoteTradeRequest,
  ): Promise<DrydockResult<QuoteTradeResponse>> {
    try {
      if (req.mode === "live") {
        const generic = await quoteGenericLive(req);
        if (generic) {
          return generic;
        }
      }
      const session = await sessionForMode(req);
      if (req.elapsedSeconds) {
        advanceClock(session, req.elapsedSeconds);
      }
      const actor = quoteActor(session, req.side);
      const fill = executeTrade(
        session,
        actor,
        req.side,
        req.amountQuote,
        req.amountBase,
      );
      const live =
        req.mode === "live" && req.liveAddress
          ? await resolveLiveAddress(req.liveAddress)
          : null;
      return ok({
        engine:
          req.mode === "live"
            ? {
                ...LIVE_TOKEN_ENGINE,
                quoteKind: session.quoteMethod ?? (session.migrated ? "damm-v2" : "dbc"),
              }
            : engineMeta(session.approximateDynamicFee),
        mint: live?.ok ? live.value.mint : undefined,
        inputKind: live?.ok ? live.value.inputKind : undefined,
        quoteMethod:
          req.mode === "live"
            ? session.quoteMethod ?? (session.migrated ? "damm-v2" : "dbc")
            : undefined,
        side: req.side,
        amountIn: fill.amountIn,
        amountOut: fill.amountOut,
        amountOutAsset:
          req.side === "sell"
            ? session.quoteMint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
              ? "USDC"
              : "SOL"
            : undefined,
        feeQuote: fill.feeQuote,
        feeBps: fill.feeBps,
        priceImpact: fill.priceImpact,
        poolAfter: toPoolState(session),
        ...(fill.note ? { note: fill.note } : {}),
      });
    } catch (error) {
      const mapped = codedError(error);
      return fail(mapped.code, mapped.message, mapped.field);
    }
  }

  async runScenario(
    req: RunScenarioRequest,
  ): Promise<DrydockResult<RunScenarioResponse>> {
    try {
      const scenario: Scenario = req.scenario;
      if (!scenario) {
        return fail("invalid-request", "scenario is required", "scenario");
      }
      const session = await sessionForMode({
        mode: scenario.mode,
        launch: scenario.launch,
        liveAddress: scenario.liveAddress,
        holderGroups: scenario.holderGroups,
        clockStartUnix: scenario.clockStartUnix,
      });
      const ran = runScenarioSession(session, scenario);
      const result = ran.result;
      return ok({
        engine:
          scenario.mode === "live"
            ? {
                ...LIVE_TOKEN_ENGINE,
                quoteKind:
                  session.quoteMethod ??
                  (session.migrated ? "damm-v2" : "dbc"),
              }
            : result.engine,
        quoteMethod:
          scenario.mode === "live"
            ? session.quoteMethod ?? (session.migrated ? "damm-v2" : "dbc")
            : undefined,
        result,
      });
    } catch (error) {
      const mapped = codedError(error);
      return fail(mapped.code, mapped.message, mapped.field);
    }
  }

  async loadLiveToken(
    req: LoadLiveTokenRequest,
  ): Promise<DrydockResult<LoadLiveTokenResponse>> {
    try {
      if (!req.address) {
        return fail("invalid-request", "address is required", "address");
      }
      const live = await loadLiveSession(
        req.address,
        req.candleIntervalSeconds ?? 300,
        req.candleLimit ?? 1000,
      );
      return ok({
        engine: LIVE_TOKEN_ENGINE,
        snapshot: live.snapshot,
      });
    } catch (error) {
      const mapped = codedError(error);
      return fail(
        mapped.code === "invalid-request" && /invalid address/i.test(mapped.message)
          ? "invalid-request"
          : mapped.code,
        mapped.message,
        "address",
      );
    }
  }

  async pollLiveToken(
    req: PollLiveTokenRequest,
  ): Promise<DrydockResult<PollLiveTokenResponse>> {
    try {
      if (!req.address) {
        return fail("invalid-request", "address is required", "address");
      }
      const polled = await pollLiveDisplay(req);
      if (!polled.ok) return polled;
      return ok({
        engine: LIVE_TOKEN_ENGINE,
        snapshot: polled.value.snapshot,
        cursor: polled.value.cursor,
        changed: polled.value.changed,
      });
    } catch (error) {
      const mapped = codedError(error);
      return fail(mapped.code, mapped.message, "address");
    }
  }

  async subscribeLiveToken(
    req: SubscribeLiveTokenRequest,
    onSnapshot: (snapshot: LiveTokenSnapshot) => void,
  ): Promise<DrydockResult<LiveTokenSubscription>> {
    try {
      if (!req.address) {
        return fail("invalid-request", "address is required", "address");
      }
      return subscribeLiveDisplay(req, onSnapshot);
    } catch (error) {
      const mapped = codedError(error);
      return fail(mapped.code, mapped.message, "address");
    }
  }

  async impactPreview(
    req: ImpactPreviewRequest,
  ): Promise<DrydockResult<ImpactPreviewResponse>> {
    try {
      if (req.mode === "live" && req.liveAddress) {
        const resolved = await resolveLiveAddress(req.liveAddress);
        if (!resolved.ok) {
          return resolved;
        }
        if (
          resolved.value.activeVenue !== "dbc" &&
          resolved.value.activeVenue !== "damm-v2"
        ) {
          const sellerGroupId = req.sellerGroupId ?? "dev-bag";
          const shares = req.supplyShareBpsList ?? [100, 300, 500, 1000];
          const loaded = await loadLiveSession(req.liveAddress);
          const supplyAtoms = loaded.session.totalSupplyAtoms;
          const rows: ImpactPreviewRow[] = [];
          let quoteMethod = resolved.value.quoteMethod;
          for (const supplyShareBps of shares) {
            const tokenAtoms =
              (supplyAtoms * BigInt(supplyShareBps)) / BigInt(10_000);
            const amountBase = formatUiAmount(
              tokenAtoms,
              loaded.session.baseDecimals,
            );
            const quoted = await quoteGenericLive({
              mode: "live",
              liveAddress: req.liveAddress,
              side: "sell",
              amountBase,
            });
            if (!quoted || !quoted.ok) {
              const price = loaded.snapshot.pool.price;
              rows.push({
                supplyShareBps,
                tokenAmount: amountBase,
                quoteOut: "0",
                feeQuote: "0",
                priceImpact: {
                  priceBefore: price,
                  priceAfter: price,
                  impactBps: 0,
                  quoteDelta: "0",
                  baseDelta: "0",
                },
              });
              continue;
            }
            quoteMethod = quoted.value.quoteMethod ?? quoteMethod;
            rows.push({
              supplyShareBps,
              tokenAmount: quoted.value.amountIn,
              quoteOut: quoted.value.amountOut,
              feeQuote: quoted.value.feeQuote,
              priceImpact: quoted.value.priceImpact,
            });
          }
          return ok({
            engine: { ...LIVE_TOKEN_ENGINE, quoteKind: quoteMethod },
            sellerGroupId,
            quoteMethod,
            rows,
          });
        }
      }
      const session = await sessionForMode(req);
      const sellerGroupId = req.sellerGroupId ?? "dev-bag";
      const seller = session.holders.find((group) => group.id === sellerGroupId);
      const shares = req.supplyShareBpsList ?? [100, 300, 500, 1000];
      const rows: ImpactPreviewRow[] = [];
      for (const supplyShareBps of shares) {
        const tokenAtoms =
          (session.totalSupplyAtoms * BigInt(supplyShareBps)) / BigInt(10_000);
        const bag = seller
          ? parseUiAmount(seller.tokenAmount, session.baseDecimals)
          : BigInt(0);
        if (!seller || bag < tokenAtoms || tokenAtoms === BigInt(0)) {
          const price = currentPrice(session);
          rows.push({
            supplyShareBps,
            tokenAmount: formatUiAmount(tokenAtoms, session.baseDecimals),
            quoteOut: "0",
            feeQuote: "0",
            priceImpact: {
              priceBefore: price,
              priceAfter: price,
              impactBps: 0,
              quoteDelta: "0",
              baseDelta: "0",
            },
          });
          continue;
        }
        const clone = cloneSession(session);
        const fill = executeTrade(
          clone,
          sellerGroupId,
          "sell",
          undefined,
          formatUiAmount(tokenAtoms, session.baseDecimals),
        );
        rows.push({
          supplyShareBps,
          tokenAmount: fill.amountIn,
          quoteOut: fill.amountOut,
          feeQuote: fill.feeQuote,
          priceImpact: fill.priceImpact,
        });
      }
      return ok({
        engine:
          req.mode === "live"
            ? {
                ...LIVE_TOKEN_ENGINE,
                quoteKind:
                  session.quoteMethod ?? (session.migrated ? "damm-v2" : "dbc"),
              }
            : engineMeta(session.approximateDynamicFee),
        sellerGroupId,
        quoteMethod:
          req.mode === "live"
            ? session.quoteMethod ?? (session.migrated ? "damm-v2" : "dbc")
            : undefined,
        rows,
      });
    } catch (error) {
      const mapped = codedError(error);
      return fail(mapped.code, mapped.message, mapped.field);
    }
  }

  async compareExitPaths(
    req: CompareExitPathsRequest,
  ): Promise<DrydockResult<CompareExitPathsResponse>> {
    try {
      if (!req.offChartQuoteAmount) {
        return fail(
          "invalid-request",
          "offChartQuoteAmount is required",
          "offChartQuoteAmount",
        );
      }
      const start = await sessionForMode(req);
      ensureGroup(start, req.sellerGroupId, "Dev bag");
      ensureGroup(start, req.buyerGroupId, req.buyerGroupId);
      const seller = start.holders.find((group) => group.id === req.sellerGroupId);
      const bag = seller
        ? parseUiAmount(seller.tokenAmount, start.baseDecimals)
        : BigInt(0);
      const atoms = parseUiAmount(req.tokenAmount, start.baseDecimals);
      if (!seller || bag < atoms) {
        return fail(
          "insufficient-balance",
          "seller bag is smaller than the exit amount",
          "tokenAmount",
        );
      }

      const dumpSession = cloneSession(start);
      const dumpChart = [chartPoint(dumpSession)];
      const dumpFill = executeTrade(
        dumpSession,
        req.sellerGroupId,
        "sell",
        undefined,
        req.tokenAmount,
      );
      dumpFill.stepId = "dump";
      dumpChart.push(chartPoint(dumpSession));
      const chartDump: ExitPathSummary = {
        path: "chart-dump",
        label: "Sell the bag on the curve",
        chart: dumpChart,
        fills: [dumpFill],
        priceAfterFirstEvent: dumpFill.priceAfter,
        priceAfterLaterSell: dumpFill.priceAfter,
        impactAfterFirstEventBps: dumpFill.priceImpact.impactBps,
        impactAfterLaterSellBps: dumpFill.priceImpact.impactBps,
      };

      const otcSession = cloneSession(start);
      const otcChart = [chartPoint(otcSession)];
      const otcFill = executeOffChart(
        otcSession,
        req.sellerGroupId,
        req.buyerGroupId,
        req.tokenAmount,
        req.offChartQuoteAmount,
      );
      otcFill.stepId = "otc";
      otcChart.push(chartPoint(otcSession));
      const priceAfterFirstEvent = currentPrice(otcSession);
      const impactAfterFirstEventBps = 0;
      advanceClock(otcSession, req.laterSellDelaySeconds);
      otcChart.push(chartPoint(otcSession));
      const laterFill = executeTrade(
        otcSession,
        req.buyerGroupId,
        "sell",
        undefined,
        req.tokenAmount,
      );
      laterFill.stepId = "later-sell";
      otcChart.push(chartPoint(otcSession));
      const offChartThenLaterSell: ExitPathSummary = {
        path: "off-chart-then-later-sell",
        label: "Sell off-chart, then those buyers sell later",
        chart: otcChart,
        fills: [otcFill, laterFill],
        priceAfterFirstEvent,
        priceAfterLaterSell: laterFill.priceAfter,
        impactAfterFirstEventBps,
        impactAfterLaterSellBps: laterFill.priceImpact.impactBps,
      };

      return ok({
        engine:
          req.mode === "live"
            ? {
                ...LIVE_TOKEN_ENGINE,
                quoteKind:
                  start.quoteMethod ?? (start.migrated ? "damm-v2" : "dbc"),
              }
            : engineMeta(start.approximateDynamicFee),
        quoteMethod:
          req.mode === "live"
            ? start.quoteMethod ?? (start.migrated ? "damm-v2" : "dbc")
            : undefined,
        chartDump,
        offChartThenLaterSell,
      });
    } catch (error) {
      const mapped = codedError(error);
      return fail(mapped.code, mapped.message, mapped.field);
    }
  }
}

export const drydockEngine: DrydockEngine = new DbcDrydockEngine();
