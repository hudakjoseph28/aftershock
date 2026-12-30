import {
  ArrowRight,
  ArrowUpRight,
  Zap,
  Layers,
  Search,
  FlaskConical,
  ChevronRight,
  Coins,
} from "lucide-react";
import type { State, Patch } from "@/lib/model";
import { model, tests, pct, time, sample, migratedSample } from "@/lib/model";
import { Amount, engine, useRequest, ErrorText } from "./common";
import { useState, memo } from "react";

export function Address({
  load,
  initial = "",
  pending,
  error,
}: {
  load: (ca: string) => void;
  initial?: string;
  pending: boolean;
  error?: string;
}) {
  const [address, set] = useState(initial);
  function submit(ca: string) {
    set(ca);
    load(ca.trim());
  }
  return (
    <div className="lookup">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(address);
        }}
      >
        <Search size={19} />
        <input
          aria-label="Token contract address"
          value={address}
          placeholder="Paste a Meteora token CA"
          onChange={(e) => set(e.target.value)}
        />
        <button className="primary" disabled={pending}>
          {pending ? "Loading…" : "Simulate"}
          <ArrowRight size={17} />
        </button>
      </form>
      <ErrorText message={error} />
      <button
        className="sample"
        onClick={() => submit(sample)}
        disabled={pending}
      >
        <FlaskConical size={15} /> Try sample token <ChevronRight size={14} />
      </button>
      <button
        className="sample"
        onClick={() => submit(migratedSample)}
        disabled={pending}
      >
        <FlaskConical size={15} /> Try migrated sample <ChevronRight size={14} />
      </button>
    </div>
  );
}
export function Chips({
  share,
  set,
}: {
  share: number;
  set: (n: number) => void;
}) {
  return (
    <div className="chips">
      {[1, 3, 5, 10].map((n) => (
        <button key={n} aria-pressed={n === share} onClick={() => set(n)}>
          {n}%
        </button>
      ))}
    </div>
  );
}

const Wave = memo(function Wave() {
  return (
    <svg
      className="wave"
      viewBox="0 0 1440 520"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="thread">
          <stop stopColor="#f75d21" />
          <stop offset=".25" stopColor="#bc351a" stopOpacity=".18" />
          <stop offset=".53" stopColor="#ff6627" />
          <stop offset=".78" stopColor="#ad2d12" />
          <stop offset="1" stopColor="#ff762d" />
        </linearGradient>
      </defs>
      {Array.from({ length: 66 }, (_, i) => {
        const f = i / 65;
        return (
          <path
            key={i}
            d={`M-40 ${285 + f * 155} C190 ${490 - f * 80} 335 ${468 + f * 15} 515 ${398 + f * 65} S 720 ${134 + f * 460} 969 ${288 + f * 127} S 1270 ${456 - f * 200} 1490 ${35 + f * 238}`}
            stroke="url(#thread)"
            strokeWidth=".95"
            opacity={0.75 - 0.48 * f}
            fill="none"
          />
        );
      })}
    </svg>
  );
});
const colors = [
  "#af91ff",
  "#f87171",
  "#3edc93",
  "#ff8949",
  "#4fbaff",
  "#ed8dcd",
];
const paths = [
  "M0 5H18V15H37V25H56V35H76V45H94",
  "M0 7H36L42 8L46 39L51 43H94",
  "M0 42L16 37L26 39L42 19L53 23L69 5L78 10L94 34",
  "M0 5L12 6L18 17L30 13L38 25L51 21L62 35L76 30L86 44H94",
  "M0 43L14 36L22 40L37 21L48 28L60 14L70 18L84 4L94 10",
  "M0 5L14 10L22 7L34 24L43 19L52 32L65 28L77 43L94 45",
];
export function Tests({
  run,
  disabled = [],
}: {
  run: (i: number) => void;
  disabled?: number[];
}) {
  return (
    <div className="testgrid">
      {tests.map(([title, sub], i) => (
        <button
          disabled={disabled.includes(i)}
          title={disabled.includes(i) ? "No snapshot inventory" : undefined}
          key={title}
          onClick={() => run(i)}
        >
          <svg viewBox="0 0 96 52" aria-hidden="true">
            <defs>
              <linearGradient id={"spark" + i} x2="0" y2="1">
                <stop stopColor={colors[i]} stopOpacity=".32" />
                <stop offset="1" stopColor={colors[i]} stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={paths[i] + "V52H0Z"} fill={"url(#spark" + i + ")"} />
            <path
              d={paths[i]}
              fill="none"
              stroke={colors[i]}
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
          <span>
            <b>{title}</b>
            <small>{sub}</small>
          </span>
          <ArrowUpRight size={17} />
        </button>
      ))}
    </div>
  );
}
function Impact({
  s,
  patch,
  preset,
}: {
  s: State;
  patch: Patch;
  preset: string;
}) {
  const { scenario, seller, unit } = model(s);
  const req = {
    mode: scenario.mode,
    launch: scenario.launch,
    liveAddress: scenario.liveAddress,
    holderGroups: scenario.holderGroups,
    sellerGroupId: seller.id,
    steps: scenario.steps,
  };
  const { value, error } = useRequest(req, () => engine.impactPreview(req));
  const row = value?.rows.find((r) => r.supplyShareBps === s.share * 100);
  const after = useRequest(
    row ? [scenario.launch, row.tokenAmount] : null,
    () =>
      engine.quoteTrade({
        mode: scenario.mode,
        launch: scenario.launch,
        liveAddress: scenario.liveAddress,
        holderGroups: scenario.holderGroups,
        steps: scenario.steps,
        side: "sell",
        amountBase: row!.tokenAmount,
      }),
  );
  const move = (row?.priceImpact.impactBps ?? 0) / 100;
  const y = 28 + Math.min(96, Math.abs(move) * 4);
  return (
    <section className="impact stack">
      <div className="row">
        <h2>
          <Zap className="accent" size={21} fill="currentColor" />
          Instant impact
        </h2>
        <span className="tag">Simulated</span>
      </div>
      <span className="preset-pill">
        {preset} ·{" "}
        <Amount
          value={
            +s.config.migrationQuoteThreshold / 10 ** s.config.quoteDecimals
          }
        />{" "}
        {unit} curve
      </span>
      <div className="row control">
        <span>Sell % of supply</span>
        <Chips share={s.share} set={(share) => patch({ share })} />
      </div>
      <div className="readout" aria-live="polite">
        <div>
          <small>Price change</small>
          <strong>{row ? pct(move) : "—"}</strong>
          <div className="inline">
            <Coins size={17} className="accent" />{" "}
            <b>
              {row ? <Amount value={row.quoteOut} /> : "—"} {unit}
            </b>{" "}
            to seller
          </div>
        </div>
        <svg
          viewBox="0 0 200 150"
          aria-label="Illustration of immediate spot move"
        >
          <defs>
            <linearGradient id="fall" x2="0" y2="1">
              <stop stopColor="#f87171" stopOpacity=".35" />
              <stop offset="1" stopColor="#f87171" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[25, 55, 85, 115, 145].map((y) => (
            <path
              key={y}
              stroke="#ffffff15"
              strokeDasharray="3 4"
              d={"M0 " + y + "h200"}
            />
          ))}
          <path
            d={`M0 25H72 C101 25 86 ${y} 123 ${y}H187V150H0Z`}
            fill="url(#fall)"
          />
          <path
            d={`M0 25H72 C101 25 86 ${y} 123 ${y}H187`}
            fill="none"
            stroke="#fa7474"
            strokeWidth="3"
          />
          <circle cx="187" cy={y} r="11" fill="#fa747433" />
          <circle cx="187" cy={y} r="5" fill="#fa7474" />
        </svg>
      </div>
      <div className="poolstats">
        <span>
          Curve quote{" "}
          <b>
            {after.value ? (
              <Amount value={after.value.poolAfter.quoteReserve} />
            ) : (
              "—"
            )}{" "}
            {unit}
          </b>
        </span>
        <span>
          Market cap{" "}
          <b>
            {row ? (
              <Amount
                value={+row.priceImpact.priceAfter * +s.config.totalSupply}
              />
            ) : (
              "—"
            )}{" "}
            {unit}
          </b>
        </span>
      </div>
      <ErrorText message={error || after.error} />
      <p>
        {row && (
          <>
            A buyer holding <b>1 {unit}</b> worth of tokens would see that
            position fall to{" "}
            <b>
              <Amount value={1 + move / 100} /> {unit}
            </b>
            .
          </>
        )}
      </p>
      <button
        className="row open"
        onClick={() => {
          window.scrollTo(0, 0);
          patch({
            page: "design",
            panel: "chain",
            steps: [
              {
                id: "impact",
                label: "Supply shock",
                trigger: { type: "immediate" },
                action: {
                  type: "trade",
                  actorGroupId: seller.id,
                  side: "sell",
                  amountBase: row!.tokenAmount,
                },
              },
            ],
          });
        }}
        disabled={!row}
      >
        Open in simulator <ArrowRight size={16} />
      </button>
    </section>
  );
}
export function Home({
  s,
  patch,
  run,
  children,
  preset,
}: {
  s: State;
  patch: Patch;
  run: (i: number) => void;
  children: React.ReactNode;
  preset: string;
}) {
  return (
    <>
      <div className="hero">
        <Wave />
        <div className="wrap heroGrid">
          <div className="pitch">
            <div className="eyebrow">
              <i /> Meteora DBC simulator
            </div>
            <h1>
              Stress test your <br />
              <em>token launch.</em>
            </h1>
            <p>
              Simulate trades, holder exits, and curve migration with fake
              money. No wallet required.
            </p>
            {children}
            <button
              className="secondary"
              onClick={() => patch({ page: "design", panel: "config" })}
            >
              <Layers size={18} /> Design a fresh launch{" "}
              <ArrowRight size={17} />
            </button>
          </div>
          <div>
            <Impact s={s} patch={patch} preset={preset} />
            <small className="stamp">
              {s.config.ticker} · {time(s.clock)}
              <br />
              No later flow · Not a forecast
            </small>
          </div>
        </div>
      </div>
      <section className="wrap library">
        <div className="row">
          <h2>Stress tests</h2>
          <span>Choose a scenario to start</span>
        </div>
        <Tests run={run} />
      </section>
    </>
  );
}
