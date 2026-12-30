import { ArrowUp, ArrowDown, Trash2, Plus } from "lucide-react";
import { useState } from "react";
import type {
  HolderGroup,
  LiveTokenSnapshot,
  ScenarioStep,
  ScenarioTrigger,
  ScenarioAction,
} from "@/lib/engine/contract";
import {
  State,
  Patch,
  Model,
  step,
  buy,
  sell,
  pct,
  defaultTradeQuote,
  change,
  num,
  dec,
  time,
} from "@/lib/model";
import { Amount, engine, Field, Select, ErrorText, useRequest } from "./common";
import { Chart } from "./Charts";
import { Chips } from "./Home";

export type Props = { s: State; patch: Patch; m: Model };
export function stress(i: number, s: State, m: Model): Partial<State> {
  const { dev, top, seller, scenario } = m;
  const amount =
    scenario.mode === "design"
      ? defaultTradeQuote(s.config, m.unit)
      : m.unit === "USDC"
        ? "25"
        : "1";
  const steps: ScenarioStep[] = [];
  const patch: Partial<State> = { panel: "chain", steps };
  if (i === 3) return { panel: "compare" };
  if (i < 2 && dev) {
    if (!+dev.tokenAmount && scenario.mode === "design" && !+s.dev)
      patch.dev = amount;
    const n = i === 0 ? 4 : 1;
    for (let j = 0; j < n; j++) {
      if (j)
        steps.push(step("w" + j, "Delay", { type: "wait", seconds: s.delay }));
      steps.push(
        step("clip" + j, n === 1 ? "Worst case" : "Dev clip " + (j + 1), {
          type: "trade",
          side: "sell",
          actorGroupId: dev.id,
          supplyShareBps: Math.round(10000 / (n - j)),
        }),
      );
    }
  } else if (i === 2) {
    steps.push(
      buy("entry", "me", amount, "Entry"),
      step(
        "exit",
        "Exit position",
        {
          type: "trade",
          actorGroupId: "me",
          side: "sell",
          supplyShareBps: 10000,
        },
        { type: "elapsed-seconds", seconds: s.delay },
      ),
    );
  } else if (i === 4 && seller)
    steps.push(
      buy("wave", "wave", amount, "Buy wave"),
      sell(
        "early",
        seller.id,
        dec(+seller.tokenAmount * 0.25),
        "Early holders",
      ),
    );
  else if (i === 5 && top)
    steps.push(sell("top", top.id, top.tokenAmount, "Worst case"));
  return patch;
}

function Editor({
  item,
  update,
  m,
  s,
}: {
  item: ScenarioStep;
  update: (v: Partial<ScenarioStep>) => void;
  m: Model;
  s: State;
}) {
  const a = item.action,
    t = item.trigger;
  const action = (v: ScenarioAction) => update({ action: v }),
    trigger = (v: ScenarioTrigger) => update({ trigger: v });
  const actor = (label: string, id: string, set: (id: string) => void) => (
    <label>
      {label}
      <select value={id} onChange={(e) => set(e.target.value)}>
        {m.actors.map((g) => (
          <option key={g.id} value={g.id}>
            {g.kind === "bundle" ? "Suspected bundle" : g.label}
          </option>
        ))}
      </select>
    </label>
  );
  const triggers: ScenarioTrigger[] = [
    { type: "immediate" },
    { type: "elapsed-seconds", seconds: 30 },
    {
      type: "after-step",
      stepId: s.steps.find((x) => x.id !== item.id)?.id ?? "",
    },
    { type: "price-at-or-below", price: "0.000000001" },
    { type: "price-at-or-above", price: "0.000000001" },
    { type: "market-cap-at-or-below", marketCapQuote: "1" },
    { type: "market-cap-at-or-above", marketCapQuote: "1" },
    { type: "supply-share-sold", groupId: m.seller?.id ?? "me", shareBps: 100 },
  ];
  const { mode, launch, liveAddress } = m.scenario;
  const snapshot = useRequest(
    t.type === "price-at-or-below" ? { mode, launch, liveAddress } : null,
    () => engine.runScenario({ scenario: { ...m.scenario, steps: [] } }),
  );
  const spot = snapshot.value?.result.poolAfter.price;
  const kind = a.type === "trade" ? a.side : a.type;
  return (
    <div className="stack edit">
      <label>
        Label
        <input
          value={item.label}
          onChange={(e) => update({ label: e.target.value })}
        />
      </label>
      <Select
        label="If"
        options={triggers.map((x) => x.type)}
        value={t.type}
        onChange={(v) => trigger(triggers.find((x) => x.type === v)!)}
      />
      {"seconds" in t && (
        <Field
          label="Elapsed seconds"
          value={t.seconds}
          onChange={(v) => trigger({ ...t, seconds: +v })}
        />
      )}
      {"price" in t && (
        <Field
          label={"Spot in " + m.unit}
          value={t.price}
          onChange={(price) => trigger({ ...t, price })}
        />
      )}
      {t.type === "price-at-or-below" && spot && (
        <Field
          label="Drawdown from snapshot %"
          min={-100000}
          max={99.99}
          value={Number(
            ((1 - Number(t.price) / Number(spot)) * 100).toFixed(5),
          )}
          onChange={(v) =>
            trigger({ ...t, price: dec(+spot * (1 - Number(v) / 100), 18) })
          }
        />
      )}
      {"marketCapQuote" in t && (
        <Field
          label={"Market cap in " + m.unit}
          value={t.marketCapQuote}
          onChange={(marketCapQuote) => trigger({ ...t, marketCapQuote })}
        />
      )}
      {"groupId" in t && (
        <>
          {actor("Holder", t.groupId, (groupId) => trigger({ ...t, groupId }))}
          <Field
            label="Supply sold (bps)"
            value={t.shareBps}
            onChange={(v) => trigger({ ...t, shareBps: +v })}
          />
        </>
      )}
      {"stepId" in t && (
        <label>
          After
          <select
            value={t.stepId}
            onChange={(e) => trigger({ ...t, stepId: e.target.value })}
          >
            <option value="">Choose step</option>
            {s.steps.map(
              (x, i) =>
                x !== item && (
                  <option value={x.id} key={x.id}>
                    {i + 1}. {x.label}
                  </option>
                ),
            )}
          </select>
        </label>
      )}
      <Select
        label="Then"
        options={["buy", "sell", "wait", "off-chart-sale"]}
        value={kind}
        onChange={(v) =>
          action(
            v === "buy"
              ? buy("", "me", defaultTradeQuote(s.config, m.unit)).action
              : v === "sell"
                ? sell("", m.seller?.id ?? "me", "1000000").action
                : v === "wait"
                  ? { type: "wait", seconds: 30 }
                  : {
                      type: "off-chart-sale",
                      sellerGroupId: m.seller?.id ?? "me",
                      buyerGroupId: "otc",
                      tokenAmount: "1000000",
                      quoteAmount: "0.001",
                    },
          )
        }
      />
      {a.type === "wait" ? (
        <Field
          label="Wait seconds"
          value={a.seconds}
          onChange={(v) => action({ ...a, seconds: +v })}
        />
      ) : a.type === "off-chart-sale" ? (
        <div className="fields">
          {actor("Seller", a.sellerGroupId, (sellerGroupId) =>
            action({ ...a, sellerGroupId }),
          )}
          {actor("Buyer", a.buyerGroupId, (buyerGroupId) =>
            action({ ...a, buyerGroupId }),
          )}
          <Field
            label="Tokens"
            value={a.tokenAmount}
            onChange={(tokenAmount) => action({ ...a, tokenAmount })}
          />
          <Field
            label={"Total " + m.unit}
            value={a.quoteAmount}
            onChange={(quoteAmount) => action({ ...a, quoteAmount })}
          />
        </div>
      ) : (
        <>
          {actor("Actor", a.actorGroupId, (actorGroupId) =>
            action({ ...a, actorGroupId }),
          )}
          {a.side === "buy" ? (
            <Field
              label={"Total fake " + m.unit}
              value={a.amountQuote ?? ""}
              onChange={(amountQuote) => action({ ...a, amountQuote })}
            />
          ) : (
            <>
              <Select
                label="Sell by"
                value={a.supplyShareBps === undefined ? "Tokens" : "Bag %"}
                options={["Tokens", "Bag %"]}
                onChange={(v) =>
                  action({
                    type: "trade",
                    side: "sell",
                    actorGroupId: a.actorGroupId,
                    ...(v === "Tokens"
                      ? { amountBase: "1000000" }
                      : { supplyShareBps: 10000 }),
                  })
                }
              />
              {a.supplyShareBps === undefined ? (
                <Field
                  label="Tokens"
                  value={a.amountBase ?? ""}
                  onChange={(amountBase) => action({ ...a, amountBase })}
                />
              ) : (
                <Field
                  label="% of remaining bag"
                  max={100}
                  value={a.supplyShareBps / 100}
                  onChange={(v) =>
                    action({ ...a, supplyShareBps: Math.round(+v * 100) })
                  }
                />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
export function Chain({ s, m, patch }: Props) {
  const [side, setSide] = useState<"buy" | "sell">("buy"),
    [amount, set] = useState(() =>
      m.scenario.mode === "design" ? defaultTradeQuote(s.config, m.unit) : "1",
    ),
    [stop, setStop] = useState("15");
  const { scenario, supply, unit, seller } = m;
  const { mode, launch, liveAddress } = scenario;
  const tokens = dec((+amount * supply) / 100, 6);
  const req = {
    mode,
    launch,
    liveAddress,
    holderGroups: scenario.holderGroups,
    steps: scenario.steps,
    side,
    ...(side === "buy" ? { amountQuote: amount } : { amountBase: tokens }),
  };
  const quote = useRequest(+amount > 0 ? req : null, () =>
    engine.quoteTrade(req),
  );
  const q = quote.value,
    p = q?.priceImpact;
  const entry = s.steps.find(
    (x) =>
      x.id === "entry" &&
      x.action.type === "trade" &&
      x.action.actorGroupId === "me" &&
      x.action.side === "buy",
  );
  const base = useRequest(
    entry ? { ...scenario, steps: [...m.opening, entry] } : null,
    () =>
      engine.runScenario({
        scenario: { ...scenario, steps: [...m.opening, entry!] },
      }),
  );
  const spot = base.value?.result.poolAfter.price;
  const [open, expand] = useState("");
  const replace = (steps: ScenarioStep[]) => patch({ steps });
  function append(item: ScenarioStep) {
    replace([...s.steps, item]);
    expand(item.id);
    requestAnimationFrame(() =>
      document
        .getElementById("event-" + item.id)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  function move(i: number, j: number) {
    const steps = s.steps.slice();
    steps.splice(j, 0, ...steps.splice(i, 1));
    replace(steps);
  }
  return (
    <>
      <section className="card stack">
        <h2>Trade ticket</h2>
        <div className="choices">
          {(["buy", "sell"] as const).map((x) => (
            <button
              key={x}
              aria-pressed={x === side}
              onClick={() => {
                setSide(x);
                set(
                  x === "buy"
                    ? m.scenario.mode === "design"
                      ? defaultTradeQuote(s.config, m.unit)
                      : "1"
                    : "5",
                );
              }}
            >
              {x === "buy" ? "Buy" : "Sell"}
            </button>
          ))}
        </div>
        <Field
          label={
            side === "buy" ? "Buy · fake " + unit : "Sell · % of total supply"
          }
          value={amount}
          onChange={set}
        />
        {side === "sell" && (
          <Chips share={+amount} set={(n) => set(String(n))} />
        )}
        {q && p && (
          <>
            <small>
              Standalone snapshot quote ·{" "}
              {side === "buy" ? "You" : seller?.label}
              {q.note ? ` · ${q.note}` : ""}
            </small>
            <dl>
              {Object.entries({
                Receive: (
                  <>
                    <Amount value={q.amountOut} tokens={side === "buy"} />{" "}
                    {side === "buy" ? "tokens" : unit}
                  </>
                ),
                "Price impact": pct(p.impactBps / 100),
                "Spot change": pct(change(p.priceBefore, p.priceAfter)),
                Fee: (
                  <>
                    <Amount value={q.feeQuote} /> {unit} · {q.feeBps} bps
                  </>
                ),
              }).map(([k, v]) => (
                <div key={k} className="row">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <ErrorText
          message={
            quote.error ||
            (side === "sell" && (!seller || +tokens > +seller.tokenAmount)
              ? "Insufficient snapshot inventory."
              : undefined)
          }
        />
        <button
          className="primary"
          disabled={
            !q ||
            (side === "sell" && (!seller || +tokens > +seller.tokenAmount))
          }
          onClick={() => {
            const id = crypto.randomUUID();
            append(
              side === "buy"
                ? buy(id, "me", amount)
                : sell(id, seller.id, tokens),
            );
          }}
        >
          <Plus size={16} />
          Add trade to chain
        </button>
      </section>
      <section className="card stack">
        <div className="row">
          <h2>Scenario chain</h2>
          <button onClick={() => replace([])}>Clear</button>
        </div>
        <small>
          Edits run immediately. Triggers fill at the resulting pool price. A
          stop can fill worse than its level.
        </small>
        {spot && entry && (
          <>
            <Field
              label="Stop · % below entry spot"
              value={stop}
              max={100}
              onChange={setStop}
            />
            <div className="fields">
              {["Set stop", "Set ladder"].map((label, j) => (
                <button
                  key={label}
                  className="secondary"
                  onClick={() => {
                    const exit = (id: string, multiple: number, bps: number) =>
                      step(
                        id,
                        label,
                        {
                          type: "trade",
                          side: "sell",
                          actorGroupId: "me",
                          supplyShareBps: bps,
                        },
                        j
                          ? {
                              type: "price-at-or-above",
                              price: dec(+spot * multiple, 18),
                            }
                          : {
                              type: "price-at-or-below",
                              price: dec(+spot * multiple, 18),
                            },
                      );
                    replace([
                      ...s.steps.filter(
                        (x) => !["exit", "exit2"].includes(x.id),
                      ),
                      ...(j
                        ? [exit("exit", 1.3, 5000), exit("exit2", 1.5, 10000)]
                        : [exit("exit", 1 - +stop / 100, 10000)]),
                    ]);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <small>
              Sets absolute levels from the entry quote. Ladder uses 1.3× and
              1.5×.
            </small>
          </>
        )}
        {m.opening.length > 0 && (
          <small>
            First · Dev bag buys {s.dev} {unit}
          </small>
        )}
        {s.steps.map((x, i) => (
          <div className="step" id={"event-" + x.id} key={x.id}>
            <div className="row">
              <button
                onClick={() => expand(open === x.id ? "" : x.id)}
                aria-expanded={open === x.id}
              >
                {i + 1}. {x.label || "Edit step"}
                <small>
                  {x.trigger.type} →{" "}
                  {x.action.type === "trade" ? (
                    <>
                      {x.action.side}{" "}
                      {x.action.side === "buy" ? (
                        <>
                          <Amount value={x.action.amountQuote ?? 0} /> {unit}
                        </>
                      ) : x.action.supplyShareBps !== undefined ? (
                        num(x.action.supplyShareBps / 100) + "% of bag"
                      ) : (
                        <>
                          <Amount tokens value={x.action.amountBase ?? 0} />{" "}
                          tokens
                        </>
                      )}
                    </>
                  ) : x.action.type === "wait" ? (
                    x.action.seconds + "s wait"
                  ) : (
                    "off-chart sale"
                  )}
                </small>
              </button>
              <button
                aria-label="Move up"
                disabled={!i}
                onClick={() => move(i, i - 1)}
              >
                <ArrowUp size={16} />
              </button>
              <button
                aria-label="Move down"
                disabled={i === s.steps.length - 1}
                onClick={() => move(i, i + 1)}
              >
                <ArrowDown size={16} />
              </button>
              <button
                aria-label="Remove step"
                onClick={() => replace(s.steps.filter((y) => y !== x))}
              >
                <Trash2 size={15} />
              </button>
            </div>
            {open === x.id && (
              <Editor
                item={x}
                s={s}
                m={m}
                update={(v) =>
                  replace(s.steps.map((y) => (y === x ? { ...x, ...v } : y)))
                }
              />
            )}
          </div>
        ))}
        <button
          className="secondary"
          onClick={() =>
            append(
              buy(
                crypto.randomUUID(),
                "wave",
                m.scenario.mode === "design"
                  ? defaultTradeQuote(s.config, m.unit)
                  : "1",
                "New event",
              ),
            )
          }
        >
          <Plus size={16} /> Add event
        </button>
      </section>
    </>
  );
}

export function Compare({
  s,
  m,
  patch,
  snap,
  quoteUsd,
  holderGroupsAfter,
}: Props & {
  snap?: LiveTokenSnapshot;
  quoteUsd?: number;
  holderGroupsAfter?: HolderGroup[];
}) {
  const { unit, seller: startSeller, supply, scenario } = m;
  const holderGroups = scenario.holderGroups;
  const seller =
    (holderGroupsAfter ?? holderGroups).find((group) => group.id === startSeller?.id) ??
    startSeller;
  const amount = dec((s.share * supply) / 100, 6);
  const valid =
    seller &&
    +amount > 0 &&
    +amount <= +seller.tokenAmount &&
    Number.isInteger(s.slices) &&
    s.slices >= 1 &&
    s.slices <= 30 &&
    s.delay >= 0 &&
    +s.fixed >= 0 &&
    s.discount >= 0 &&
    s.discount <= 100;
  const { mode, launch, liveAddress } = scenario;
  const origin = {
    mode,
    launch,
    liveAddress,
    holderGroups,
    steps: scenario.steps,
  };
  const quote = useRequest(valid ? origin : null, () =>
    engine.quoteTrade({ ...origin, side: "sell", amountBase: "1" }),
  );
  const spot = quote.value?.priceImpact.priceBefore;
  const paid = s.fixed || dec(Number(spot) * +amount * (1 - s.discount / 100));
  const req = {
    ...origin,
    holderGroups,
    sellerGroupId: seller?.id,
    buyerGroupId: "otc",
    tokenAmount: amount,
    offChartQuoteAmount: paid,
    laterSellDelaySeconds: s.delay,
  };
  const comparison = useRequest(valid && spot ? req : null, () =>
    engine.compareExitPaths(req),
  );
  const a = comparison.value?.chartDump,
    b = comparison.value?.offChartThenLaterSell;
  const per = valid ? Math.floor((+amount * 1e6) / s.slices) / 1e6 : 0;
  const steps = valid
    ? Array.from({ length: s.slices }, (_, i) =>
        sell(
          "slice" + i,
          seller.id,
          dec(i === s.slices - 1 ? +amount - per * i : per, 6),
          "Slice " + (i + 1),
        ),
      )
    : [];
  const sliced = { ...scenario, holderGroups, steps: [...scenario.steps, ...steps] };
  const preview = useRequest(valid ? sliced : null, () =>
    engine.runScenario({ scenario: sliced }),
  );
  const r = preview.value?.result;
  return (
    <section className="card stack">
      <h2>Compare exits</h2>
      <small>
        Standalone snapshot · {seller?.label} · running a comparison replaces
        the chain and removes any first buy.
      </small>
      <div className="fields">
        <Field
          label="Supply %"
          value={s.share}
          onChange={(v) => patch({ share: +v })}
        />
        <Field
          label="Slices"
          value={s.slices}
          min={1}
          max={30}
          step="1"
          onChange={(v) => patch({ slices: +v })}
        />
        <Field
          label="Discount %"
          value={s.discount}
          onChange={(v) => patch({ discount: +v, fixed: "" })}
        />
        <Field
          label={"Fixed total " + unit}
          value={s.fixed}
          onChange={(fixed) => patch({ fixed })}
        />
        <Field
          label="Resale delay (s)"
          value={s.delay}
          onChange={(v) => patch({ delay: +v })}
        />
      </div>
      <ErrorText
        message={
          !valid
            ? "Check inventory, discount and slice count (1–30)."
            : comparison.error || preview.error || quote.error
        }
      />
      {r && (
        <>
          <small>
            Simulated slices · Not a forecast · No later flow ·{" "}
            {time(scenario.clockStartUnix!)}
          </small>
          <Chart
            result={r}
            live={snap}
            supply={m.supply}
            unit={unit}
            quoteUsd={quoteUsd}
            ticker={snap?.symbol || s.config.ticker}
            imageUrl={snap?.imageUrl}
            devId={m.dev?.id}
          />
          <p>
            <Amount tokens value={per} /> tokens per slice ·{" "}
            <Amount value={r.fills.reduce((n, f) => n + +f.amountOut, 0)} />{" "}
            fake {unit} out · {pct(change(r.chart[0].price, r.poolAfter.price))}
          </p>
          <button
            className="primary"
            onClick={() => patch({ steps, panel: "chain", dev: "0" })}
          >
            Run slices in chain
          </button>
        </>
      )}
      {a && b && (
        <>
          <dl>
            {["On-chart dump", "Off-chart sale", "Later buyer sell"].map(
              (label, i) => (
                <div key={label} className="row">
                  <dt>{label}</dt>
                  <dd>
                    <Amount
                      value={(i ? b : a).fills[i === 2 ? 1 : 0]?.amountOut ?? 0}
                    />{" "}
                    {unit} ·{" "}
                    {pct(
                      [
                        a.impactAfterFirstEventBps,
                        b.impactAfterFirstEventBps,
                        b.impactAfterLaterSellBps,
                      ][i] / 100,
                    )}
                  </dd>
                </div>
              ),
            )}
          </dl>
          <button
            className="secondary"
            onClick={() =>
              patch({
                panel: "chain",
                dev: "0",
                steps: [
                  step("transfer", "Off-chart sale", {
                    type: "off-chart-sale",
                    sellerGroupId: seller.id,
                    buyerGroupId: "otc",
                    tokenAmount: amount,
                    quoteAmount: paid,
                  }),
                  step("delay", "Resale delay", {
                    type: "wait",
                    seconds: s.delay,
                  }),
                  sell("resale", "otc", amount, "Later buyer sell"),
                ],
              })
            }
          >
            Run off-chart path
          </button>
        </>
      )}
    </section>
  );
}
