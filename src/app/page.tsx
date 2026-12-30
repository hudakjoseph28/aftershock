"use client";
import { useState, useEffect, useRef } from "react";
import { House, Layers, Radio, Link2, Check, Box } from "lucide-react";
import type {
  LiveTokenSnapshot,
  ListPresetsResponse,
} from "@/lib/engine/contract";
import { State, Patch, initial, model } from "@/lib/model";
import { Home, Address } from "@/components/Home";
import { engine, ErrorText } from "@/components/common";
import { Workspace } from "@/components/Workspace";
import { stress } from "@/components/Chain";

export default function Page() {
  const [data, init] = useState<ListPresetsResponse>(),
    [s, set] = useState<State>(),
    [snap, freeze] = useState<LiveTokenSnapshot>(),
    [error, fail] = useState(""),
    [pending, wait] = useState(false),
    [copied, copy] = useState(false);
  const serial = useRef(0);
  const drafts = useRef<
    Partial<
      Record<State["page"], { state: State; snapshot?: LiveTokenSnapshot }>
    >
  >({});
  const [version, bump] = useState(0);
  async function load(address: string, base: State, restore = false) {
    const id = ++serial.current;
    fail("");
    wait(false);
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address))
      return fail("Enter a valid Solana mint, pool or config address.");
    wait(true);
    const r = await engine.loadLiveToken({
      address,
      candleIntervalSeconds: 300,
      candleLimit: 1000,
    });
    if (serial.current !== id) return;
    wait(false);
    if (!r.ok)
      return fail(
        r.error.code === "not-dbc"
          ? "Unsupported pool. Use Meteora DBC or migrated DAMM v2. " +
              r.error.message
          : r.error.message,
      );
    const token = r.value.snapshot;
    if (token.pool.migrated && !token.pool.dammV2PoolAddress)
      return fail("Migrated pool has no verified DAMM v2 address.");
    if (restore && base.clock !== token.fetchedAtUnix)
      fail(
        "The shared inputs were restored with a newer snapshot. Results may differ.",
      );
    freeze(token);
    bump((x) => x + 1);
    set({
      ...base,
      page: "live",
      address,
      clock: token.fetchedAtUnix,
      panel: restore ? base.panel : "chain",
      steps: restore ? base.steps : [],
    });
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    let active = true;
    engine.listPresets().then((r) => {
      if (!active) return;
      if (!r.ok) return fail(r.error.message);
      init(r.value);
      const realistic =
        r.value.presets.find((preset) => preset.id === "bags-default") ??
        r.value.presets.find((preset) => preset.id !== "small-practice") ??
        r.value.presets[0];
      const start = initial(realistic.config);
      set(start);
      if (location.hash.startsWith("#scenario="))
        try {
          const saved: State = JSON.parse(
            decodeURIComponent(location.hash.slice(10)),
          );
          if (
            !["design", "home", "live"].includes(saved.page) ||
            !saved.config?.feeSchedule ||
            !Array.isArray(saved.config.curve) ||
            !Array.isArray(saved.steps) ||
            saved.steps.some((x) => !x?.action || !x?.trigger) ||
            !["none", "quiet", "mixed", "continuation"].includes(saved.flow) ||
            !Number.isFinite(new Date(saved.clock * 1000).valueOf())
          )
            throw Error();
          if (
            !["chain", "config", "compare"].includes(saved.panel) ||
            typeof saved.address !== "string" ||
            !Number.isFinite(saved.share) ||
            saved.steps.length > 100 ||
            saved.steps.some(
              (x) =>
                typeof x.label !== "string" ||
                typeof x.id !== "string" ||
                typeof x.trigger.type !== "string" ||
                typeof x.action.type !== "string",
            )
          )
            throw Error();
          set(saved);
          if (saved.page === "live" && saved.address)
            load(saved.address, saved, true);
        } catch {
          fail("Unable to restore scenario link.");
        }
    });
    return () => {
      active = false;
      serial.current++;
    };
  }, []);
  if (!s || !data)
    return (
      <main id="main" className="wrap loading">
        {error || "Loading Drydock…"}
        {error && (
          <button className="secondary" onClick={() => location.reload()}>
            Retry
          </button>
        )}
      </main>
    );
  const mock = data.engine.quoteKind === "mock";
  const patch: Patch = (changes) => {
    if (changes.page) {
      serial.current++;
      wait(false);
      fail("");
      window.scrollTo(0, 0);
    }
    set((current) => ({ ...current!, ...changes }));
    copy(false);
  };
  function navigate(page: State["page"]) {
    serial.current++;
    wait(false);
    fail("");
    drafts.current[s!.page] = { state: s!, snapshot: snap };
    const previous = drafts.current[page];
    freeze(previous?.snapshot);
    set(
      previous?.state ?? {
        ...initial(
          (
            data!.presets.find((preset) => preset.id === "bags-default") ??
            data!.presets.find((preset) => preset.id !== "small-practice") ??
            data!.presets[0]
          ).config,
        ),
        page,
        panel: page === "design" ? "config" : "chain",
      },
    );
    history.replaceState(null, "", location.pathname);
    window.scrollTo(0, 0);
  }
  const m = model(s, snap);
  const address = (
    <Address
      initial={s.address}
      pending={pending}
      error={error}
      load={(ca) => load(ca, s)}
    />
  );
  async function share() {
    const link =
      location.origin +
      location.pathname +
      "#scenario=" +
      encodeURIComponent(JSON.stringify(s));
    history.replaceState(null, "", link);
    try {
      await navigator.clipboard.writeText(link);
      copy(true);
      setTimeout(() => copy(false), 2000);
    } catch {
      window.prompt("Copy this scenario link", link);
    }
  }
  return (
    <>
      <header>
        <div className="wrap bar">
          <button className="brand" onClick={() => navigate("home")}>
            <svg viewBox="0 0 38 38" width="36" height="36" aria-hidden="true">
              <path
                d="M4 9V32H34V9"
                fill="none"
                stroke="#ff6b30"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M8 19L13 12H28L30 16L29 24H12Z M16 7H23V13H16Z M8 26H30V28H8Z"
                fill="#ff6b30"
              />
            </svg>
            Drydock
          </button>
          <nav>
            {(["home", "design", "live"] as const).map((page, i) => {
              const Icon = [House, Layers, Radio][i];
              return (
                <button
                  key={page}
                  aria-current={page === s.page ? "page" : undefined}
                  onClick={() => page !== s.page && navigate(page)}
                >
                  <Icon size={16} />
                  {["Overview", "Fresh launch", "Live token"][i]}
                </button>
              );
            })}
          </nav>
          <span className="network" title={data.engine.disclaimer}>
            <Box size={14} />
            {mock ? "MOCK ENGINE" : "FAKE MONEY"}
          </span>
          <button className="secondary share" onClick={share}>
            {copied ? <Check size={16} /> : <Link2 size={16} />}
            <span>{copied ? "Copied!" : "Copy scenario link"}</span>
          </button>
        </div>
      </header>
      <main id="main">
        {s.page === "home" ? (
          <Home
            preset={
              data.presets.find((p) => p.id === s.config.id)?.name ??
              s.config.name
            }
            s={s}
            patch={patch}
            run={(i) => {
              patch({ ...stress(i, s, m), page: "design" });
              window.scrollTo(0, 0);
            }}
          >
            {address}
          </Home>
        ) : (
          <div className="wrap work stack">
            {s.page === "live" && (
              <div className="stack">
                {!snap && (
                  <>
                    <h1>Load a live token</h1>
                    <p>
                      Use a Meteora DBC mint, pool or config. Unmigrated curves
                      stay on DBC. Migrated pools require DAMM v2.
                    </p>
                  </>
                )}
                {address}
              </div>
            )}
            <small>{data.engine.disclaimer}</small>
            {(s.page === "design" || snap) && (
              <Workspace
                key={version}
                s={s}
                patch={patch}
                presets={data.presets}
                snap={snap}
                m={m}
                mock={mock}
                solUsd={data.engine.solUsd}
                onSnap={freeze}
              />
            )}
          </div>
        )}
        {s.page === "home" && (
          <p className="wrap disclaimer">{data.engine.disclaimer}</p>
        )}
      </main>
    </>
  );
}
