import { presetById } from "@/lib/drydock/presets";
import {
  createDesignSession,
  defaultDesignHolders,
  executeTrade,
  advanceClock,
} from "@/lib/drydock/session";
import { generateBackgroundTape } from "@/lib/launch-plan/generator";
import type { FlowShape } from "@/lib/launch-plan/types";
import type { Fill } from "@/lib/drydock/contract";

export const maxDuration = 120;

// Replay the same opening as /launch-plan, then append each selected episode
// to one session so creator and crowd inventories carry through the whole run.
export async function POST(request: Request) {
  try {
    const { buy, conditions } = await request.json();
    if (
      typeof buy !== "string" ||
      !/^\d{1,8}(\.\d{1,9})?$/.test(buy) ||
      +buy <= 0 ||
      !Array.isArray(conditions) ||
      conditions.length > 5 ||
      new Set(conditions).size !== conditions.length
    )
      throw Error();
    const launch = presetById("bags-default")!.config;
    const session = createDesignSession(launch, defaultDesignHolders(launch));
    const fills: Fill[] = [];
    const tape = (shape: FlowShape) =>
      generateBackgroundTape(launch, { shape, seed: 42 }).intents;
    const early = tape("early-wallets-trim");
    function trade(id: string, quote?: string, bps = 5000, seconds = 1) {
      advanceClock(session, seconds);
      fills.push(
        executeTrade(
          session,
          id,
          quote ? "buy" : "sell",
          quote,
          undefined,
          quote ? undefined : bps,
        ),
      );
    }
    trade("dev-bag", buy, 0, 0);
    let clock = 0;
    for (const intent of early.slice(0, 5)) {
      trade(
        intent.actorGroupId,
        intent.amountQuote,
        0,
        intent.tSeconds - clock,
      );
      clock = intent.tSeconds;
    }
    for (const condition of conditions) {
      switch (condition) {
        case "snipers":
          for (const intent of tape("near-instant-bond")
            .filter((i) => i.side === "buy")
            .slice(0, 7))
            trade("fast-" + intent.actorGroupId, intent.amountQuote, 0, 0.2);
          break;
        case "trim":
          for (const intent of early.slice(5, 12))
            trade(intent.actorGroupId, intent.amountQuote);
          for (const id of new Set(
            early.slice(0, 12).map((i) => i.actorGroupId),
          ))
            trade(id);
          break;
        case "bond":
          for (const i of tape("near-instant-bond")) {
            if (session.migrated) break;
            if (i.side === "buy") trade(i.actorGroupId, i.amountQuote);
          }
          if (!session.migrated) throw Error();
          for (const g of session.holders
            .filter((g) => g.id.startsWith("background-") && +g.tokenAmount > 0)
            .slice(0, 4))
            trade(g.id, undefined, 2500);
          break;
        case "slices":
          for (let i = 0; i < 5; i++) trade("dev-bag", undefined, 1000, 15);
          break;
        case "wave":
          for (const i of tape("healthy-buy-wave").slice(0, 24))
            trade("wave-" + i.actorGroupId, i.amountQuote);
          break;
        default:
          throw Error();
      }
    }
    return Response.json({ fills });
  } catch {
    return Response.json(
      {
        error:
          "Could not fill this condition. Try a different sequence or creator buy.",
      },
      { status: 400 },
    );
  }
}
