import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (file) =>
  readFileSync(new URL("../extension/" + file, import.meta.url), "utf8");
const mint = "2hLvoft3xug6DCKFoZvdoc3FcVvUn3iFmk7LMg1rBAGS";
const other = "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh";
const pair = "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw";

test("MV3 assets and scripts are present", () => {
  const m = JSON.parse(read("manifest.json"));
  assert.equal(m.manifest_version, 3);
  for (const file of [
    ...m.content_scripts.flatMap((c) => c.js),
    m.background.service_worker,
    "options.js",
  ])
    new vm.Script(read(file));
  for (const file of [
    m.action.default_popup,
    ...m.web_accessible_resources.flatMap((r) => r.resources),
  ])
    assert(read(file));
});

test("host routes preserve input case and exclude non-Solana routes", () => {
  const scope = { URL };
  vm.runInNewContext(read("client.js"), scope);
  const { detect } = scope.aftershockClient;
  for (const path of [
    "axiom.trade/meme/",
    "backup.axiom.trade/t/",
    "axiom.trade/token/",
    "dexscreener.com/solana/",
    "gmgn.ai/sol/token/ref_",
    "fomo.family/tokens/solana/",
    "fomo.family/x/solana/",
  ]) {
    for (const id of [mint, pair, pair.toLowerCase(), other.toLowerCase()])
      assert.equal(detect("https://" + path + id + "?chain=sol"), id);
  }
  for (const route of [
    "axiom.trade/t/" + mint + "?chain=eth",
    "fomo.family/prices/" + mint,
    "gmgn.ai/bsc/token/" + mint,
    "dexscreener.com/?token=" + mint,
    "fomo.family/",
  ])
    assert.equal(detect("https://" + route), "");
});

test("only missing endpoints and network failures mark the server unavailable", async () => {
  const scope = { URL, AbortSignal, TypeError };
  vm.runInNewContext(read("client.js"), scope);
  const resolve = () =>
    scope.aftershockClient.request("http://localhost", "resolve", {
      address: mint,
    });
  for (const status of [400, 404, 429, 500, 502]) {
    scope.fetch = async () => new Response("error", { status });
    assert.equal((await resolve()).offline, status === 404);
  }
  scope.fetch = async () => {
    throw new TypeError("offline");
  };
  assert((await resolve()).offline);
  scope.fetch = async () => Response.json({ ok: true, value: { mint } });
  assert.equal((await resolve()).value.mint, mint);
});

test("two isolated samples with sell paths, unknown confidence and SOL hops", () => {
  const scope = {};
  vm.runInNewContext(read("fixtures.js"), scope);
  assert.equal(scope.aftershockFixture(pair), undefined);
  for (const id of [mint, other]) {
    const api = scope.aftershockFixture(id.toLowerCase());
    const { snapshot } = api("live/load");
    assert.equal(snapshot.mint, id);
    const wallets = snapshot.holders.map((h) => h.owner);
    const scores = api("wallet-confidence", { wallets }).wallets;
    assert(scores.some((r) => r.score === null));
    assert(scores.some((r) => r.score >= 80));
    assert(scores.some((r) => r.score !== null && r.score < 40));
    assert.equal(
      api("wallet-analytics", { wallets }).wallets[0].solFlows[0].hops.length,
      2,
    );
    for (const preset of ["top-5-holders", "top-10-holders", "supply-share"]) {
      const q = api("what-if", { preset });
      assert.equal(q.candles.at(-1).close, q.after.priceQuote);
      assert(q.percentMoveBps < 0);
    }
  }
});

test("locked chart drawings use the host scale, remount, then clear", async () => {
  const window = new EventTarget(),
    element = {
      isConnected: true,
      checkVisibility: () => true,
      getBoundingClientRect: () => ({ width: 800, height: 400 }),
    };
  const shapes = new Map();
  let tick,
    resolution = "5",
    close = 100;
  function createMultipointShape(points, options) {
    assert(options.disableSave && options.lock);
    const id = Symbol();
    shapes.set(id, { points, options });
    return Promise.resolve(id);
  }
  const chart = {
    symbol: () => mint + "/USD/MCAP",
    resolution: () => resolution,
    exportData: async () => ({ data: [[12000, 1, 1, 1, close]] }),
    createMultipointShape,
    createShape: () => {
      throw Error("unsupported");
    },
    removeEntity: (id) => shapes.delete(id),
  };
  window.document = {
    querySelectorAll: () => [],
    querySelector: () => element,
  };
  window.tradingViewApi = { activeChart: () => chart };
  vm.runInNewContext(read("bridge.js"), {
    window,
    CustomEvent,
    clearInterval: () => {},
    setInterval: (fn) => {
      tick = fn;
    },
  });
  const project = (data) =>
    window.dispatchEvent(
      new CustomEvent("as:project", { detail: JSON.stringify(data) }),
    );
  project({
    ids: [mint],
    before: 10,
    after: 8,
    candles: [{ open: 10, close: 8, high: 11, low: 7 }],
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shapes.size, 3);
  assert.equal([...shapes.values()][0].points[0].time, 12300);
  assert.equal([...shapes.values()].at(-1).points[0].price, 80);
  resolution = "15";
  close = 0.001;
  window.tradingViewApi = { activeChart: () => ({ ...chart }) };
  await tick();
  assert.equal(shapes.size, 3);
  assert.equal([...shapes.values()][0].points[0].time, 12900);
  assert.equal([...shapes.values()].at(-1).points[0].price, 0.0008);
  project(null);
  assert.equal(shapes.size, 0);
});
