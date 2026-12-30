"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Link2, Search, Box } from "lucide-react";
import { engine } from "@/components/common";
import type {
  LiveTokenSnapshot,
  ListPresetsResponse,
} from "@/lib/engine/contract";
import { sample, migratedSample } from "@/lib/model";
import { defaults, type Settings } from "@/lib/planner";
import { Simulator } from "@/components/Simulator";

function Pixels({ dev = false }) {
  const rows = dev
    ? [
        "....3....",
        "...343...",
        "..23432..",
        ".1234321.",
        "012343210",
        "..12.21..",
      ]
    : [
        "........4",
        "......334",
        "...2..344",
        ".122.2334",
        "012212333",
        "001112222",
      ];
  return (
    <div className="pixels" aria-hidden>
      {rows
        .join("")
        .split("")
        .map((c, i) => (
          <i
            key={i}
            style={{
              background: [
                "#7343eb",
                "#9355ef",
                "#ce58bc",
                "#f17b51",
                "#ffae26",
              ][+c],
            }}
          />
        ))}
    </div>
  );
}
function Address({ load }: { load: (ca: string) => void }) {
  const [ca, set] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        load(ca.trim());
      }}
    >
      <div className="search">
        <Search size={18} />
        <input
          aria-label="Token contract address"
          value={ca}
          onChange={(e) => set(e.target.value)}
          placeholder="Paste token address"
        />
        <button className="action">
          Load token <ArrowRight size={16} />
        </button>
      </div>
      <div className="samples">
        Try{" "}
        <button type="button" onClick={() => load(sample)}>
          <b>GME</b> Live DBC
        </button>
        <button type="button" onClick={() => load(migratedSample)}>
          <b>SAN</b> Migrated DAMM v2
        </button>
      </div>
    </form>
  );
}

export default function Page() {
  const [data, init] = useState<ListPresetsResponse>(),
    [s, set] = useState<Settings>(),
    [snap, freeze] = useState<LiveTokenSnapshot>(),
    [error, fail] = useState(""),
    [pending, wait] = useState(false),
    [paused, pause] = useState(false),
    [change, switcher] = useState(false),
    [copied, copy] = useState("");
  const serial = useRef(0),
    drafts = useRef<Partial<Record<Settings["page"], Settings>>>({});
  async function load(address: string, base: Settings, restore = false) {
    const id = ++serial.current;
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address))
      return fail("Check the address. Paste a Solana mint or pool address.");
    wait(true);
    fail("");
    const r = await engine.loadLiveToken({
      address,
      candleIntervalSeconds: 300,
      candleLimit: 1000,
    });
    if (id !== serial.current) return;
    wait(false);
    if (!r.ok)
      return fail(
        ["not-dbc", "unknown-mint"].includes(r.error.code)
          ? "Token not found. Try a Meteora DBC or migrated DAMM v2 pool."
          : "Could not load this pool. Check the address or try again shortly.",
      );
    const token = r.value.snapshot;
    if (token.pool.migrated && !token.pool.dammV2PoolAddress)
      return fail("The migrated pool has no verified DAMM v2 address.");
    if (restore && base.clock !== token.fetchedAtUnix)
      fail("Shared inputs restored with a newer snapshot. Results may differ.");
    freeze(token);
    pause(false);
    switcher(false);
    set({ ...base, page: "live", address, clock: token.fetchedAtUnix });
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    let active = true;
    engine.listPresets().then((r) => {
      if (!active) return;
      if (!r.ok) return fail(r.error.message);
      init(r.value);
      const start = defaults(
        (
          r.value.presets.find((p) => p.id === "bags-default") ??
          r.value.presets[0]
        ).config,
      );
      set(start);
      if (location.hash.startsWith("#scenario="))
        try {
          const saved: Settings = {
            ...start,
            ...JSON.parse(decodeURIComponent(location.hash.slice(10))),
          };
          if (
            !Number.isInteger(saved.launch) ||
            saved.launch < 0 ||
            saved.launch > 4 ||
            !["design", "live", "home"].includes(saved.page) ||
            !saved.config?.feeSchedule ||
            !Array.isArray(saved.config.curve) ||
            !Array.isArray(saved.steps) ||
            saved.steps.length > 100 ||
            saved.steps.some((x) => !x?.action || !x?.trigger) ||
            !Array.isArray(saved.wallets) ||
            !Array.isArray(saved.patterns) ||
            !saved.patterns.length ||
            saved.patterns.length > 3 ||
            saved.patterns.some((i) => ![0, 1, 2, 3].includes(i)) ||
            !Number.isInteger(saved.slices) ||
            saved.slices < 1 ||
            saved.slices > 100 ||
            typeof saved.address !== "string" ||
            !Number.isFinite(saved.clock)
          )
            throw Error();
          set(saved);
          if (saved.page === "live" && saved.address)
            load(saved.address, saved, true);
        } catch {
          fail("Unable to restore this scenario link.");
        }
    });
    return () => {
      active = false;
    };
  }, []);
  const live = s?.page === "live";
  useEffect(() => {
    if (!live || !snap || paused || pending) return;
    let active = true;
    const timer = setTimeout(async () => {
      const r = await engine.loadLiveToken({
        address: snap.address,
        candleIntervalSeconds: 300,
        candleLimit: 1000,
      });
      if (!active) return;
      if (r.ok) {
        freeze(r.value.snapshot);
        set((old) => old && { ...old, clock: r.value.snapshot.fetchedAtUnix });
      } else {
        pause(true);
        fail("Refresh paused. Resume live updates to retry.");
      }
    }, 30000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [snap, live, paused, pending]);
  if (!s || !data)
    return (
      <main id="main" className="wrap loading">
        {error ? (
          <>
            {error} <button onClick={() => location.reload()}>Retry</button>
          </>
        ) : (
          <div className="skeleton">Loading Drydock…</div>
        )}
      </main>
    );
  const start = defaults(
    (data.presets.find((p) => p.id === "bags-default") ?? data.presets[0])
      .config,
  );
  function go(page: Settings["page"]) {
    drafts.current[s!.page] = s;
    serial.current++;
    wait(false);
    fail("");
    switcher(false);
    set(drafts.current[page] ?? { ...start, page });
    history.replaceState(null, "", location.pathname + location.search);
    window.scrollTo(0, 0);
  }
  async function share() {
    const url =
      location.href.split("#")[0] +
      "#scenario=" +
      encodeURIComponent(JSON.stringify(s));
    try {
      await navigator.clipboard.writeText(url);
      copy("Copied");
      setTimeout(() => copy(""), 1800);
    } catch {
      window.prompt("Copy scenario link", url);
    }
  }
  const home = s.page === "home",
    address = <Address load={(a) => load(a, start)} />;
  return (
    <div className={home ? "overview" : "workspace"}>
      <div className="sky" aria-hidden>
        <div className="stars" />
        {home && <div className="outline">DRYDOCK</div>}
      </div>
      <header className="wrap">
        <button
          className="brand"
          onClick={() => go("home")}
          aria-label="Drydock overview"
        >
          <svg width="34" height="32" viewBox="0 0 34 32" fill="currentColor">
            <path d="M7 2h12a14 14 0 1 1 0 28H1l1.5-6H19a8 8 0 1 0 0-16H5.5zM5 11h13a5 5 0 0 1 0 10H3z" />
          </svg>
          Drydock
        </button>
        <nav>
          <button aria-pressed={live} onClick={() => go("live")}>
            Trader
          </button>
          <button
            aria-pressed={s.page === "design"}
            onClick={() => go("design")}
          >
            Dev
          </button>
        </nav>
        <span className="tag">
          <Box size={14} /> Fake money
        </span>
      </header>
      <main id="main" className="wrap">
        {error && (
          <div className="error" role="alert">
            {error}
            <button aria-label="Dismiss" onClick={() => fail("")}>
              ×
            </button>
          </div>
        )}
        {pending ? (
          <div className="skeleton" role="status">
            Loading mainnet pool and holders…
          </div>
        ) : home ? (
          <div className="landing">
            <div className="hero">
              <h1>
                What if they sell<span>?</span>
              </h1>
              <p>
                Simulate big wallet exits on a live token or test your own
                launch.
              </p>
            </div>
            <div className="doors">
              <section className="ticket cream">
                <Pixels />
                <h2>Trader</h2>
                <p>Test what happens if big wallets sell.</p>
                <div className="tear" />
                {address}
              </section>
              <section className="ticket charcoal">
                <Pixels dev />
                <h2>Dev</h2>
                <p>Plan a healthy launch before it goes live.</p>
                <div className="tear" />
                <button className="action design" onClick={() => go("design")}>
                  Design a launch <ArrowRight size={19} />
                </button>
              </section>
            </div>
          </div>
        ) : live && !snap ? (
          <section className="ticket cream single">
            <Pixels />
            <h2>Live token</h2>
            <p>Load a Meteora DBC or migrated DAMM v2 token.</p>
            <div className="tear" />
            {address}
          </section>
        ) : (
          <>
            <div className="toolbar">
              <h1>{live ? "Live token" : "Launch planner"}</h1>
              <span className="pill">Simulated · Not a forecast</span>
              <button onClick={share}>
                <Link2 size={15} />
                {copied || "Copy link"}
              </button>
            </div>
            {live && change && <div className="switch">{address}</div>}
            <Simulator
              key={s.page + s.address}
              s={s}
              edit={(v) => set((old) => old && { ...old, steps: [], ...v })}
              data={data}
              snap={live ? snap : undefined}
              paused={paused}
              toggle={() => {
                pause(!paused);
                fail("");
              }}
              change={() => switcher(!change)}
            />
          </>
        )}
      </main>
    </div>
  );
}
