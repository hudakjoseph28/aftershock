import type { DrydockResult } from "@/lib/engine/contract";
import {
  runLaunchPlan,
  starterPlans,
  type LaunchPlanRequest,
  type FlowShape,
  type ScenarioInputs,
} from "@/lib/launch-plan/index";
import {
  styles,
  compare,
  locks,
  type Lock,
  type Rehearsal,
} from "@/lib/rehearsal";

export const maxDuration = 120;

function jsonResult<T>(body: DrydockResult<T>) {
  return Response.json(body, { status: body.ok ? 200 : 400 });
}

export async function POST(request: Request) {
  const invalid = (message: string) =>
    jsonResult({ ok: false, error: { code: "invalid-request", message } });
  try {
    const raw = await request.text();
    if (raw.length > 48000) return invalid("Launch request too large.");
    const {
      launch,
      flow,
      plan: input,
      starter,
      lock = "Off",
      scenario,
    } = JSON.parse(raw) as LaunchPlanRequest & {
      starter?: string;
      lock?: Lock;
    };
    const shape = flow?.shape ?? "healthy-buy-wave",
      seed = flow?.seed ?? 42,
      custom = flow?.custom;
    const int = (n: number, min: number, max: number) =>
      Number.isInteger(n) && n >= min && n <= max;
    const positive = (n: string) =>
      typeof n === "string" && /^\d{1,40}(\.\d{1,24})?$/.test(n) && +n > 0;
    if (
      !Object.hasOwn(styles, shape) ||
      !locks.includes(lock) ||
      !int(seed, 0, 4294967295) ||
      (custom &&
        (!int(custom.durationSeconds, 30, 3600) ||
          ![custom.intensity, custom.buyProbability].every(
            (n) => Number.isFinite(n) && n >= 0 && n <= 1,
          )))
    )
      return invalid(
        "Check crowd settings. Custom duration is 30–3600 seconds.",
      );
    if (
      !int(launch.baseDecimals, 0, 18) ||
      !int(launch.quoteDecimals, 0, 18) ||
      !int(launch.curve.length, 1, 64) ||
      !positive(launch.migrationQuoteThreshold) ||
      !positive(launch.totalSupply) ||
      !positive(launch.sqrtStartPrice) ||
      launch.curve.some(
        (c) => !positive(c.sqrtPrice) || !positive(c.liquidity),
      ) ||
      !int(launch.feeSchedule.startingFeeBps, 25, 9900) ||
      !int(
        launch.feeSchedule.endingFeeBps,
        25,
        launch.feeSchedule.startingFeeBps,
      ) ||
      !int(launch.dammFeeBps, 0, 9900)
    )
      return invalid(
        "Check curve values and fees. Ending fee cannot exceed opening fee.",
      );
    const starters = starterPlans(launch);
    const plan = input ?? starters.find((p) => p.id === (starter ?? "hold"));
    if (
      !plan ||
      !Array.isArray(plan.rungs) ||
      plan.rungs.length > 12 ||
      new Set(plan.rungs.map((r) => r.id)).size !== plan.rungs.length
    )
      return invalid("Choose a plan with up to 12 unique rungs.");
    for (const { side, trigger: t, size, slice, id } of plan.rungs) {
      if (
        typeof id !== "string" ||
        !id ||
        !["buy", "sell"].includes(side) ||
        (side === "buy"
          ? size.kind !== "quote" || !positive(size.amount)
          : size.kind !== "bag-share-bps" || !int(size.bps, 1, 10000)) ||
        (slice &&
          (!int(slice.count, 1, 20) || !int(slice.intervalSeconds, 1, 3600)))
      )
        return invalid(
          "Use positive sizes, 1–20 slices and 1–3600 seconds between slices.",
        );
      if (
        ![
          "launch",
          "at-bond",
          "elapsed-seconds",
          "market-cap-at-or-above",
          "market-cap-at-or-below",
        ].includes(t.type) ||
        ((t.type === "market-cap-at-or-above" ||
          t.type === "market-cap-at-or-below") &&
          !positive(t.marketCapQuote)) ||
        (t.type === "elapsed-seconds" && !int(t.seconds, 0, 3600))
      )
        return invalid("Check trigger levels and times.");
    }
    if (scenario && !validScenario(scenario, positive, int))
      return invalid(
        "Check scenario inputs. Counts are 0–24, slice counts 1–20, and buy size must be positive.",
      );
    const run = (shape: FlowShape) => {
      const blocked: string[] = [];
      // Drop the earliest violating rung and replay before deciding on later triggers.
      for (;;) {
        const result = runLaunchPlan({
          launch,
          flow: { shape, seed, custom },
          scenario,
          // Keep the final custom bucket aligned with the requested horizon.
          candleIntervalSeconds:
            shape === "custom" && custom && custom.durationSeconds % 15 !== 0
              ? 1
              : undefined,
          plan: {
            ...plan,
            rungs: plan.rungs.filter((r) => !blocked.includes(r.id)),
          },
        });
        const unlock =
          lock === "Until bond"
            ? (result.timeToBondSeconds ?? Infinity)
            : lock === "5m"
              ? 300
              : lock === "60s"
                ? 60
                : 0;
        const early = result.fills.find(
          (f) =>
            f.actor === "creator" && f.side === "sell" && f.tSeconds < unlock,
        );
        if (!early?.rungId || blocked.includes(early.rungId))
          return { result, blocked };
        blocked.push(early.rungId);
      }
    };
    const current = run(shape);
    const comparison = compare.map((key) => {
      const { result: r, blocked } = key === shape ? current : run(key);
      return {
        shape: key,
        bond: r.timeToBondSeconds,
        cap: r.chart.at(-1)!.marketCapQuote,
        proceeds: r.creator.proceedsQuote,
        pnl: r.ordinaryBuyer.pnlQuote,
        blocked: blocked.length,
      };
    });
    return jsonResult<Rehearsal>({
      ok: true,
      value: { ...current, comparison, starters, plan },
    });
  } catch {
    return invalid(
      "Unable to rehearse this plan. Check the curve, fees and rung sizes.",
    );
  }
}

function validScenario(
  scenario: ScenarioInputs,
  positive: (n: string) => boolean,
  int: (n: number, min: number, max: number) => boolean,
): boolean {
  if (typeof scenario !== "object" || scenario === null) return false;
  if (
    scenario.creatorInitialBuy !== undefined &&
    !positive(scenario.creatorInitialBuy)
  )
    return false;
  const countOk = (value: boolean | number | undefined) =>
    value === undefined ||
    typeof value === "boolean" ||
    (typeof value === "number" && int(value, 0, 24));
  if (
    !countOk(scenario.snipers) ||
    !countOk(scenario.clippers) ||
    !countOk(scenario.earlySellers) ||
    !countOk(scenario.bondDip) ||
    !countOk(scenario.buyWave)
  )
    return false;
  const slices = scenario.timeSlicedSells;
  if (slices === undefined || typeof slices === "boolean") return true;
  if (typeof slices === "number") return int(slices, 1, 20);
  if (typeof slices !== "object" || slices === null) return false;
  return (
    (slices.count === undefined || int(slices.count, 1, 20)) &&
    (slices.intervalSeconds === undefined ||
      int(slices.intervalSeconds, 1, 3600)) &&
    (slices.bagShareBps === undefined || int(slices.bagShareBps, 1, 10000))
  );
}
