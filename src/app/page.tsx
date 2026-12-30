"use client";
import { useState, useEffect, useRef } from "react";
import { ArrowRight, PanelsTopLeft, Search } from "lucide-react";
import { BRAND_NAME, MARK } from "@/lib/brand";
import { sample, migratedSample } from "@/lib/model";
import { valid } from "@/lib/analysis";
import { Token } from "@/components/Trader";
import { Builder } from "@/components/Builder";

function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext("2d")!;
    function draw() {
      const w = innerWidth,
        h = innerHeight,
        d = Math.min(devicePixelRatio, 2);
      canvas.width = w * d;
      canvas.height = h * d;
      ctx.scale(d, d);
      let seed = 51;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < (w * h) / 1300; i++) {
        const x = random() * w,
          y = random() * h,
          r = random() ** 5 * 1.25 + 0.35;
        ctx.fillStyle = "rgba(239,227,255," + (0.12 + random() * 0.6) + ")";
        ctx.fillRect(x, y, r, r);
      }
      const arc = (x: number) =>
        h * 1.05 - h * 0.32 * ((x / w - 0.47) * 2) ** 2;
      const colors = ["#8353ff", "#ad79ff", "#ed7ad1", "#ff9261", "#ffca7a"];
      for (let i = 0; i < 15500; i++) {
        const x = random() * w,
          y = arc(x) + (random() - 0.57) * random() ** 2 * h * 0.53;
        const size = 0.5 + random() ** 4 * 2;
        ctx.globalAlpha = random() ** 3 * 0.88;
        ctx.fillStyle = colors[Math.floor(random() * 3 + (x / w) * 1.95)];
        ctx.fillRect(x, y, size, size);
      }
      for (let i = 0; i < 11; i++) {
        ctx.beginPath();
        ctx.globalAlpha = 0.14;
        ctx.strokeStyle = colors[i % 4];
        for (let x = 0; x <= w; x += 2)
          ctx.lineTo(
            x,
            arc(x) +
              (i - 5) * h * 0.012 +
              Math.sin((x / w) * 6 + i * 0.45) * h * 0.04,
          );
        ctx.stroke();
      }
      for (const [x, y, l] of [
        [0.14, 0.32, 115],
        [0.85, 0.22, 155],
        [0.92, 0.56, 68],
        [0.23, 0.79, 90],
        [0.66, 0.82, 58],
        [0.05, 0.61, 48],
      ]) {
        const gradient = ctx.createLinearGradient(
          w * x,
          h * y,
          w * x + l,
          h * y - l * 0.62,
        );
        gradient.addColorStop(0, "#fff4de");
        gradient.addColorStop(0.11, "#ec90d5");
        gradient.addColorStop(1, "#8353ff00");
        ctx.strokeStyle = gradient;
        ctx.globalAlpha = 0.88;
        ctx.beginPath();
        ctx.moveTo(w * x, h * y);
        ctx.lineTo(w * x + l, h * y - l * 0.62);
        ctx.stroke();
      }
    }
    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, []);
  return <canvas aria-hidden ref={ref} />;
}
export default function Page() {
  const [mode, go] = useState("home"),
    [address, set] = useState(""),
    [watch, restore] = useState<string[]>([]),
    [buy, seed] = useState("10"),
    [input, write] = useState(""),
    [error, fail] = useState("");
  function load(ca: string, keys: string[] = []) {
    if (!valid(ca)) return fail("Paste a valid Solana mint or pool address.");
    set(ca);
    restore(keys);
    go("trader");
    fail("");
    window.history.replaceState(
      null,
      "",
      "/?" + new URLSearchParams({ token: ca, watch: keys.join(",") }),
    );
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search),
      token = params.get("token");
    if (token) load(token, params.get("watch")?.split(","));
    else if (location.hash.startsWith("#scenario="))
      try {
        const saved = JSON.parse(decodeURIComponent(location.hash.slice(10)));
        if (saved.page === "live" && typeof saved.address === "string")
          load(
            saved.address,
            Array.isArray(saved.wallets)
              ? saved.wallets.filter((w: unknown) => typeof w === "string")
              : [],
          );
        else if (saved.page === "design") {
          if (+saved.dev > 0) seed(String(saved.dev));
          go("dev");
        }
      } catch {
        fail("Could not read this scenario link.");
      }
  }, []);
  function home() {
    go("home");
    set("");
    write("");
    fail("");
    window.history.replaceState(null, "", "/");
  }
  return (
    <div className={mode === "home" ? "sky" : ""}>
      {mode === "home" && <Sky />}
      <header className="wrap">
        <button className="brand" onClick={home}>
          <span dangerouslySetInnerHTML={{ __html: MARK }} />
          {BRAND_NAME}
        </button>
        <nav>
          <button
            aria-pressed={mode !== "dev"}
            onClick={() => {
              if (mode === "dev") {
                go(address ? "trader" : "home");
                if (address)
                  restore(
                    new URLSearchParams(location.search)
                      .get("watch")
                      ?.split(",") ?? [],
                  );
              }
            }}
          >
            Trader
          </button>
          <button aria-pressed={mode === "dev"} onClick={() => go("dev")}>
            Dev
          </button>
        </nav>
        <a href="/overlay-demo">
          <PanelsTopLeft size={16} /> Overlay
        </a>
      </header>
      <main id="main" className="wrap">
        {mode === "trader" ? (
          <Token key={address} address={address} initial={watch} back={home} />
        ) : mode === "dev" ? (
          <Builder initial={buy} />
        ) : (
          <div className="hero">
            <h1>
              What if they <em>sell?</em>
            </h1>
            <p>Watch large wallets and see how a sale could move market cap.</p>
            <form
              className="search"
              onSubmit={(e) => {
                e.preventDefault();
                load(input.trim());
              }}
            >
              <Search size={21} />
              <input
                aria-label="Token contract address"
                placeholder="Paste a Solana token address"
                value={input}
                onChange={(e) => write(e.target.value)}
              />
              <button>
                Load token <ArrowRight size={17} />
              </button>
            </form>
            {error && <p role="alert">{error}</p>}
            <div className="samples">
              Try a token{" "}
              <button onClick={() => load(migratedSample)}>
                <i />
                SAN
              </button>
              <button onClick={() => load(sample)}>
                <i />
                GME
              </button>
            </div>
            <a href="/overlay-demo">
              <PanelsTopLeft size={16} />
              Try the floating overlay <ArrowRight size={15} />
            </a>
          </div>
        )}
      </main>
    </div>
  );
}
