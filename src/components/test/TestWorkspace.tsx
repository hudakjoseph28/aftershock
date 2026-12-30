"use client";

import { Keypair, Transaction } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { HealthStatus, TransactionKind } from "@/lib/contract";
import {
  ensureWalletSession,
  fetchSession,
  getConnectedWallet,
  signDevnetTransaction,
  subscribeWallet,
} from "@/lib/wallet/client";
import { base64ToBytes, bytesToBase64 } from "@/lib/wallet/bytes";
import { isUserCancel } from "@/lib/wallet/errors";
import { TopBar } from "@/components/shell/top-bar";
import { Coin } from "@/components/shell/coin";
import { ConfirmWallet } from "@/components/wallet/ConfirmWallet";
import { ConnectPhantom } from "@/components/wallet/ConnectPhantom";
import { GuardedInput } from "@/components/wallet/GuardedInput";
import { InspectorDrawer } from "@/components/inspector";
import { AddressPanel } from "@/components/test/AddressRows";
import {
  fetchConfigs,
  fetchFaucetStatus,
  fetchHealth,
  fetchHistory,
  fetchPool,
  fetchPreviews,
  fetchQuote,
  fetchWallet,
  prepareTransaction,
  requestFaucet,
  submitTransaction,
  type HistoryRow,
} from "@/components/test/api";
import { ARTWORK_PRESETS, type ArtworkId } from "@/components/test/artwork";
import { CurveChart, FeeChart } from "@/components/test/Charts";
import { COMPARE_LABELS, RAIL_STEPS, TEST_COPY } from "@/components/test/copy";
import {
  explorerTx,
  formatFeeBps,
  formatGraduationSol,
  formatLamports,
  formatPriceSol,
  formatSol,
  formatTokenAmount,
  isTicker,
  parseSolToLamports,
  parseTokensToBase,
  percentOf,
  shortAddress,
  utf8Bytes,
} from "@/components/test/format";
import type {
  LiveConfig,
  LivePool,
  PresetPreview,
  QuoteView,
  RailId,
  Receipt,
  TestPresetId,
  TxPhase,
  WalletBalances,
} from "@/components/test/types";

const LAUNCH_BUFFER_LAMPORTS = BigInt("20000000");
const BUY_CHIPS = ["0.005", "0.01", "0.02"];
const SELL_CHIPS = [25, 50, 100];

export function TestWorkspace() {
  const [started, setStarted] = useState(false);
  const [rail, setRail] = useState<RailId>("compare");
  const [previews, setPreviews] = useState<PresetPreview[]>([]);
  const [configs, setConfigs] = useState<LiveConfig[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [faucetAvailable, setFaucetAvailable] = useState<boolean | null>(null);
  const [selected, setSelected] = useState<TestPresetId>("simple");
  const [compareIds, setCompareIds] = useState<TestPresetId[]>(["simple", "anti-sniper", "steep", "layered"]);
  const [wallet, setWallet] = useState<string | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [name, setName] = useState("Test Coin");
  const [ticker, setTicker] = useState("TEST");
  const [description, setDescription] = useState("");
  const [artwork, setArtwork] = useState<ArtworkId>("01");
  const [live, setLive] = useState<LivePool | null>(null);
  const [mint, setMint] = useState<string | null>(null);
  const [tradeSide, setTradeSide] = useState<"buy" | "sell">("buy");
  const [buyAmount, setBuyAmount] = useState("0.01");
  const [sellAmount, setSellAmount] = useState("");
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [phase, setPhase] = useState<TxPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [lastReceipt, setLastReceipt] = useState<Receipt | null>(null);
  const [inspectSignature, setInspectSignature] = useState<string | null>(null);
  const [inspectKind, setInspectKind] = useState<TransactionKind | undefined>(undefined);
  const [whyFees, setWhyFees] = useState(false);

  const preview = previews.find((item) => item.id === selected) ?? previews[0] ?? null;
  const configAddress = configs.find((item) => item.id === selected)?.address ?? live?.config ?? null;
  const launched = Boolean(live);
  const solLamports = balances ? BigInt(balances.solLamports) : BigInt(0);
  const tokenBalance = balances?.tokenBaseUnits ? BigInt(balances.tokenBaseUnits) : BigInt(0);
  const historyReceipts = mergeHistoryReceipts(history, receipts);
  const fundedEnough = solLamports >= LAUNCH_BUFFER_LAMPORTS;
  const faucetReady = faucetAvailable ?? health?.faucetAvailable ?? null;

  const refreshConfigs = useCallback(async () => {
    const [nextHealth, nextConfigs, nextFaucet] = await Promise.all([
      fetchHealth(),
      fetchConfigs(),
      fetchFaucetStatus(),
    ]);
    setHealth(nextHealth);
    setConfigs(nextConfigs);
    setFaucetAvailable(nextFaucet?.available ?? nextHealth?.faucetAvailable ?? null);
  }, []);

  useEffect(() => {
    void fetchSession()
      .then((session) => {
        const connected = getConnectedWallet();
        if (session && connected && session.wallet === connected.address) {
          setWallet(connected.address);
          setSessionReady(true);
        }
      })
      .catch(() => undefined);
    const unsubscribe = subscribeWallet((account) => {
      setWallet(account?.address ?? null);
      if (!account) {
        setSessionReady(false);
        return;
      }
      void fetchSession()
        .then((session) => {
          setSessionReady(Boolean(session && session.wallet === account.address));
        })
        .catch(() => setSessionReady(false));
    });
    void fetchPreviews().then(setPreviews).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Could not load preset previews");
    });
    void refreshConfigs();
    return unsubscribe;
  }, [refreshConfigs]);

  useEffect(() => {
    if (!wallet || !sessionReady) {
      setBalances(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchWallet(wallet, mint ?? undefined);
        if (!cancelled) setBalances(next);
      } catch {
        // Keep the last known balance if a poll fails.
      }
    };
    void load();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 7000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [wallet, mint, sessionReady]);

  useEffect(() => {
    if (!sessionReady) {
      setHistory([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchHistory();
        if (!cancelled) setHistory(next);
      } catch {
        // Keep the last known history if a poll fails.
      }
    };
    void load();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 7000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [sessionReady]);

  useEffect(() => {
    if (!mint) return;
    let cancelled = false;
    const load = async () => {
      try {
        const pool = await fetchPool(mint);
        if (!cancelled) setLive(pool);
      } catch {
        // Pool may still be indexing immediately after launch.
      }
    };
    void load();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [mint]);

  useEffect(() => {
    if (!live || !launched) return;
    const amountIn =
      tradeSide === "buy"
        ? parseSolToLamports(buyAmount)
        : parseTokensToBase(sellAmount || "0");
    if (!amountIn || amountIn <= BigInt(0)) {
      setQuote(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchQuote({
          mint: live.mint,
          pool: live.pool,
          swapBaseForQuote: tradeSide === "sell",
          amountIn: amountIn.toString(),
        });
        if (!cancelled) setQuote(next);
      } catch (err) {
        if (!cancelled) {
          setQuote(null);
          setError(err instanceof Error ? err.message : TEST_COPY.amountTooLarge);
        }
      }
    };
    void load();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [live, launched, tradeSide, buyAmount, sellAmount]);

  useEffect(() => {
    if (tradeSide === "sell" && tokenBalance > BigInt(0) && sellAmount === "") {
      setSellAmount(formatTokenAmount(percentOf(tokenBalance, 25)).replace(/,/g, ""));
    }
  }, [tradeSide, tokenBalance, sellAmount]);

  const comparePresets = useMemo(
    () => previews.filter((item) => compareIds.includes(item.id)),
    [previews, compareIds],
  );

  async function onFaucet() {
    if (!wallet || !sessionReady) return;
    try {
      await ensureWalletSession();
      const result = await requestFaucet(wallet);
      if (!result.ok) setError(result.error ?? TEST_COPY.treasuryEmptyBody);
      else setError(null);
      const next = await fetchWallet(wallet, mint ?? undefined);
      setBalances(next);
      setHistory(await fetchHistory());
      await refreshConfigs();
    } catch (err) {
      setError(isUserCancel(err) ? TEST_COPY.canceled : err instanceof Error ? err.message : TEST_COPY.treasuryEmptyBody);
    }
  }

  async function runSigned(kind: "launch" | "buy" | "sell", payload: Record<string, unknown>, mintSecret?: Uint8Array) {
    if (!wallet) {
      setError(TEST_COPY.walletLine);
      return;
    }
    if (!sessionReady) {
      setError("Confirm this wallet before launching or trading.");
      return;
    }
    setError(null);
    setPhase("review");
    try {
      await ensureWalletSession();
      const prepared = await prepareTransaction({ ...payload, kind, wallet });
      setPhase("approve");
      const transaction = Transaction.from(base64ToBytes(prepared.transactionBase64));
      if (mintSecret) {
        transaction.partialSign(Keypair.fromSecretKey(mintSecret));
      }
      const signedBytes = await signDevnetTransaction(
        Uint8Array.from(transaction.serialize({ requireAllSignatures: false, verifySignatures: false })),
      );
      const signed = bytesToBase64(signedBytes);
      setPhase("confirming");
      const submitted = await submitTransaction({
        preparedId: prepared.id,
        signedTransactionBase64: signed,
      });
      if (submitted.status !== "confirmed") {
        throw new Error(TEST_COPY.failed);
      }
      const receipt: Receipt = {
        id: submitted.signature,
        time: new Date().toLocaleTimeString(),
        action: kind === "launch" ? "Launch" : kind === "buy" ? "Buy" : "Sell",
        sol: kind === "sell" ? `+${formatLamports(quote?.amountOut ?? "0")}` : kind === "buy" ? `-${buyAmount}` : "launch",
        tokens: kind === "launch" ? "+0" : kind === "buy" ? `+${formatTokenAmount(quote?.amountOut ?? "0")}` : `-${sellAmount}`,
        fee: quote ? formatLamports(quote.feeLamports) : "—",
        status: "confirmed",
        signature: submitted.signature,
      };
      setReceipts((rows) => [receipt, ...rows]);
      setLastReceipt(receipt);
      setPhase("confirmed");
      const launchedMint = prepared.mint ?? (typeof payload.mint === "string" ? payload.mint : null);
      if (kind === "launch" && launchedMint) {
        setMint(launchedMint);
        setRail("trade");
      }
      if (wallet) {
        setBalances(await fetchWallet(wallet, prepared.mint ?? mint ?? undefined));
      }
      setHistory(await fetchHistory());
      if (prepared.mint || mint) {
        setLive(await fetchPool(prepared.mint ?? mint ?? ""));
      }
    } catch (err) {
      setPhase("error");
      setError(isUserCancel(err) ? TEST_COPY.canceled : err instanceof Error ? err.message : "Transaction failed");
    }
  }

  async function onLaunch() {
    if (!wallet || !sessionReady || !configAddress) return;
    if (utf8Bytes(name.trim()) < 1 || utf8Bytes(name.trim()) > 24) {
      setError("Name must be 1–24 UTF-8 bytes");
      return;
    }
    if (!isTicker(ticker)) {
      setError("Ticker must be 2–8 uppercase letters or numbers");
      return;
    }
    const mintKeypair = Keypair.generate();
    await runSigned(
      "launch",
      {
        presetId: selected,
        config: configAddress,
        mint: mintKeypair.publicKey.toBase58(),
        name: name.trim(),
        symbol: ticker,
        description,
        artworkPreset: artwork,
      },
      mintKeypair.secretKey,
    );
  }

  async function onTrade() {
    if (!live) return;
    if (live.curveClosed) {
      setError(TEST_COPY.curveClosedTrade);
      return;
    }
    const amountIn = tradeSide === "buy" ? parseSolToLamports(buyAmount) : parseTokensToBase(sellAmount);
    if (!amountIn || amountIn <= BigInt(0)) {
      setError("Enter an amount greater than zero");
      return;
    }
    await runSigned(tradeSide, {
      pool: live.pool,
      mint: live.mint,
      amountIn: amountIn.toString(),
      swapBaseForQuote: tradeSide === "sell",
    });
  }

  function resetLaunch() {
    setLive(null);
    setMint(null);
    setQuote(null);
    setLastReceipt(null);
    setRail("deploy");
    setPhase("idle");
  }

  if (!started) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-ivory text-ink">
        <TopBar mode="test" />
        <main id="main" className="mx-auto w-full max-w-3xl px-6 py-10">
          <p className="text-xs uppercase tracking-[0.16em] text-cobalt">{TEST_COPY.eyebrow}</p>
          <h1
            className="mt-3 font-serif text-5xl leading-tight"
          >
            {TEST_COPY.headline}
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-ink-muted">{TEST_COPY.subhead}</p>
          <p className="mt-3 max-w-2xl text-sm text-ink-muted">{TEST_COPY.body}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStarted(true)}
              className="rounded-full bg-cobalt px-5 py-2.5 text-sm font-medium text-white"
            >
              {TEST_COPY.primaryCta}
            </button>
            <button
              type="button"
              onClick={() => {
                setStarted(true);
                setRail("compare");
              }}
              className="rounded-full border border-line-strong px-5 py-2.5 text-sm"
            >
              {TEST_COPY.secondaryCta}
            </button>
          </div>
          <ul className="mt-8 space-y-2 text-sm text-ink-muted">
            <li>Compare 3–4 launch presets side by side: fee schedule and curve shape.</li>
            <li>Launch a test coin on Solana devnet from your Phantom wallet.</li>
            <li>Trade that coin freely after the launch confirms.</li>
            <li>Inspect the config address and the pool address for the launch you chose.</li>
          </ul>
          <p className="mt-6 text-sm text-ink-muted">{TEST_COPY.scopeLine}</p>
          <p className="mt-2 text-sm text-ink-muted">{TEST_COPY.independence}</p>
          <p className="mt-8 text-xs text-ink-faint">{TEST_COPY.footer}</p>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ivory text-ink">
      <TopBar
        mode="test"
        balanceLabel={wallet && balances ? `${formatSol(balances.solLamports)} SOL` : undefined}
      />

      <div className="grid min-h-[calc(100vh-48px)] grid-cols-1 lg:grid-cols-[216px_minmax(0,1fr)_352px]">
        <aside className="border-b border-line p-4 lg:border-b-0 lg:border-r">
          <ol className="space-y-3">
            {RAIL_STEPS.map((step) => {
              const done =
                (step.id === "compare" && rail !== "compare") ||
                (step.id === "deploy" && launched) ||
                (step.id === "trade" &&
                  (receipts.some((row) => row.action === "Buy" || row.action === "Sell") ||
                    history.some((row) => row.kind === "buy" || row.kind === "sell")));
              const current = rail === step.id;
              return (
                <li key={step.id}>
                  <button
                    type="button"
                    onClick={() => setRail(step.id)}
                    className="flex w-full items-center gap-2 text-left text-sm"
                  >
                    <span
                      className={`inline-block h-2.5 w-2.5 rounded-full ${
                        current ? "bg-vermilion" : done ? "bg-green" : "border border-line-strong"
                      }`}
                    />
                    <span>{step.label}</span>
                    <span className="ml-auto text-[11px] text-ink-faint">
                      {current ? "Current" : done ? "Done" : "Upcoming"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </aside>

        <section id="main" className="space-y-4 p-4">
          <ConnectPhantom
            onConnected={(connected) => {
              setWallet(connected.address);
              setSessionReady(false);
            }}
            onDisconnected={() => {
              setWallet(null);
              setSessionReady(false);
            }}
          />
          {wallet && !sessionReady && (
            <ConfirmWallet
              onConfirmed={() => {
                setSessionReady(true);
              }}
            />
          )}

          {rail === "compare" && (
            <ComparePanel
              previews={previews}
              selected={selected}
              compareIds={compareIds}
              comparePresets={comparePresets}
              onSelect={(id) => {
                setSelected(id);
              }}
              onToggleCompare={(id) => {
                setCompareIds((current) =>
                  current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
                );
              }}
              configs={configs}
              whyFees={whyFees}
              onWhyFees={() => setWhyFees((open) => !open)}
            />
          )}

          {rail === "deploy" && preview && (
            <DeployPanel
              preview={preview}
              live={live}
              name={name}
              ticker={ticker}
              description={description}
              artwork={artwork}
              onName={setName}
              onTicker={(value) => setTicker(value.toUpperCase())}
              onDescription={setDescription}
              onArtwork={setArtwork}
            />
          )}

          {(rail === "trade" || rail === "inspect") && (
            <TradeDesk
              preview={preview}
              live={live}
              name={name}
              ticker={ticker}
              quote={quote}
            />
          )}

          {error && <p className="rounded-xl bg-vermilion/10 px-3 py-2 text-sm text-vermilion">{error}</p>}

          {lastReceipt && (
            <div className="rounded-2xl border border-line bg-surface p-4">
              <p className="text-sm">
                {lastReceipt.action} confirmed.{" "}
                {lastReceipt.action === "Launch" ? TEST_COPY.launchNoTokens : lastReceipt.action === "Buy" ? TEST_COPY.buyConfirmed : TEST_COPY.sellConfirmed}
              </p>
              <div className="mt-2 flex gap-3 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    setInspectSignature(lastReceipt.signature);
                    setInspectKind(kindFromAction(lastReceipt.action));
                  }}
                  className="text-cobalt"
                >
                  {TEST_COPY.seeWhatHappened}
                </button>
                {lastReceipt.action === "Launch" && (
                  <button type="button" onClick={() => setRail("trade")} className="text-cobalt">
                    {TEST_COPY.nextTrade}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        <aside className="space-y-4 border-t border-line p-4 lg:border-l lg:border-t-0">
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium uppercase tracking-wide">
                {launched ? TEST_COPY.tradeTitle : "Select preset"}
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] ${
                  launched ? "bg-green-wash text-green" : "bg-vermilion/10 text-vermilion"
                }`}
              >
                {launched ? TEST_COPY.live : TEST_COPY.preview}
              </span>
            </div>
            {preview && !launched && (
              <>
                <p className="mt-2 text-sm">{preview.title}</p>
                <p className="text-xs text-ink-muted">{preview.line}</p>
                <div className="mt-4 flex justify-center">
                  <Coin ticker={ticker} size={120} state="preview" name={name} />
                </div>
                <p className="mt-2 text-center text-xs text-ink-muted">{TEST_COPY.coinPreviewCaption}</p>
                <dl className="mt-4 space-y-2 text-sm">
                  <Row label={COMPARE_LABELS.supply} value="1,000,000,000" />
                  <Row label={COMPARE_LABELS.decimals} value="6" />
                  <Row label={COMPARE_LABELS.quoteToken} value="Devnet SOL" />
                  <Row label={COMPARE_LABELS.graduation} value={`${formatGraduationSol(preview.graduationLamports)} SOL`} />
                  <Row label={COMPARE_LABELS.feeSchedule} value={preview.feeSummary} />
                  <Row label={TEST_COPY.costLabel} value="about 0.016 SOL" />
                </dl>
                <p className="mt-2 text-xs text-ink-faint">{TEST_COPY.costHelper}</p>
                <p className="mt-2 text-xs text-ink-faint">{TEST_COPY.afterConnect}</p>
              </>
            )}

            {launched && live && (
              <TradeTicket
                live={live}
                tradeSide={tradeSide}
                buyAmount={buyAmount}
                sellAmount={sellAmount}
                quote={quote}
                tokenBalance={tokenBalance}
                phase={phase}
                onSide={setTradeSide}
                onBuyAmount={setBuyAmount}
                onSellAmount={setSellAmount}
                onTrade={() => void onTrade()}
              />
            )}

            {!launched && (
              <div className="mt-4 space-y-3">
                {faucetReady === false && (
                  <div className="rounded-xl bg-ivory p-3 text-xs">
                    <p className="font-medium">{TEST_COPY.treasuryEmptyTitle}</p>
                    <p className="mt-1">{TEST_COPY.treasuryEmptyBody}</p>
                    <p className="mt-1">{fundedEnough ? TEST_COPY.balanceEnough : TEST_COPY.balanceShort}</p>
                    <p className="mt-1">{TEST_COPY.launchStillAvailable}</p>
                  </div>
                )}
                {wallet && sessionReady && faucetReady && (
                  <button type="button" onClick={() => void onFaucet()} className="text-sm text-cobalt">
                    {TEST_COPY.getTestSol}
                  </button>
                )}
                {!configAddress && <p className="text-xs text-ink-muted">{TEST_COPY.configPending}</p>}
                <button
                  type="button"
                  disabled={!wallet || !sessionReady || !configAddress || phase === "approve" || phase === "confirming"}
                  onClick={() => void onLaunch()}
                  className="w-full rounded-full bg-cobalt px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
                >
                  {TEST_COPY.launchCta}
                </button>
                <p className="text-xs text-ink-faint">{TEST_COPY.launchHelper}</p>
                {wallet && !fundedEnough && (
                  <div className="text-xs">
                    <p>{TEST_COPY.balanceShort}</p>
                    <button
                      type="button"
                      onClick={() => wallet && void navigator.clipboard.writeText(wallet)}
                      className="mt-1 text-cobalt"
                    >
                      {TEST_COPY.copyWallet}
                    </button>
                    <a
                      href="https://faucet.solana.com"
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 block text-cobalt"
                    >
                      {TEST_COPY.openFaucet}
                    </a>
                    <p className="mt-1 text-ink-faint">{TEST_COPY.faucetHelper}</p>
                    <p className="mt-1 text-ink-faint">{TEST_COPY.returnHelper}</p>
                  </div>
                )}
                <PhaseStrip phase={phase} />
              </div>
            )}
          </div>

          <AddressPanel config={configAddress} mint={live?.mint ?? mint} pool={live?.pool ?? null} live={launched} />

          {launched && (
            <button type="button" onClick={resetLaunch} className="text-sm text-cobalt">
              {TEST_COPY.launchAnother}
            </button>
          )}
        </aside>
      </div>

      <section className="border-t border-line px-4 py-3">
        <div className="mb-2 flex items-center justify-between text-sm">
          <h2>{TEST_COPY.history}</h2>
          <span className="text-xs text-ink-faint">{historyReceipts.length} receipts</span>
        </div>
        {historyReceipts.length === 0 ? (
          <p className="text-sm text-ink-faint">No receipts yet. The next confirmed action posts the first one.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-ink-faint">
                  <th className="py-1 font-medium">Time</th>
                  <th className="py-1 font-medium">Action</th>
                  <th className="py-1 font-medium">SOL</th>
                  <th className="py-1 font-medium">Tokens</th>
                  <th className="py-1 font-medium">Fee (SOL)</th>
                  <th className="py-1 font-medium">Status</th>
                  <th className="py-1 font-medium">Signature</th>
                </tr>
              </thead>
              <tbody>
                {historyReceipts.map((row) => (
                  <tr key={row.id} className="border-t border-line font-mono">
                    <td className="py-2">{row.time}</td>
                    <td>{row.action}</td>
                    <td>{row.sol}</td>
                    <td>{row.tokens}</td>
                    <td>{row.fee}</td>
                    <td className="text-green">{row.status}</td>
                    <td>
                      {row.status === "confirmed" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setInspectSignature(row.signature);
                            setInspectKind(
                              history.find((item) => item.signature === row.signature)?.kind ??
                                kindFromAction(row.action),
                            );
                          }}
                          className="text-cobalt"
                        >
                          {shortAddress(row.signature, 4)}
                        </button>
                      ) : (
                        <a href={explorerTx(row.signature)} target="_blank" rel="noreferrer" className="text-cobalt">
                          {shortAddress(row.signature, 4)}
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-ink-faint">{TEST_COPY.footer}</p>
        <p className="text-xs text-ink-faint">{TEST_COPY.devnetOnly}</p>
      </section>
      <InspectorDrawer
        open={inspectSignature !== null}
        signature={inspectSignature}
        kind={inspectKind}
        labelContext={{
          you: wallet,
          mint: live?.mint ?? mint,
          ticker: live?.symbol || ticker,
        }}
        onClose={() => {
          setInspectSignature(null);
          setInspectKind(undefined);
        }}
      />
    </div>
  );
}

function ComparePanel({
  previews,
  selected,
  compareIds,
  comparePresets,
  onSelect,
  onToggleCompare,
  configs,
  whyFees,
  onWhyFees,
}: {
  previews: PresetPreview[];
  selected: TestPresetId;
  compareIds: TestPresetId[];
  comparePresets: PresetPreview[];
  onSelect: (id: TestPresetId) => void;
  onToggleCompare: (id: TestPresetId) => void;
  configs: LiveConfig[];
  whyFees: boolean;
  onWhyFees: () => void;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-3xl">
          {TEST_COPY.compareTitle}
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-ink-muted">{TEST_COPY.compareHelper}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {previews.map((preset) => {
          const active = preset.id === selected;
          return (
            <article
              key={preset.id}
              className={`rounded-2xl border bg-surface p-4 ${active ? "border-cobalt" : "border-line"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg">{preset.title}</h2>
                  <p className="text-sm text-ink-muted">{preset.line}</p>
                </div>
                {preset.id === "simple" && (
                  <span className="rounded-full bg-cobalt-wash px-2 py-0.5 text-[11px] text-cobalt">
                    {TEST_COPY.defaultBadge}
                  </span>
                )}
              </div>
              <div className="mt-3">
                <CurveChart
                  points={preset.curvePoints}
                  badge={TEST_COPY.preview}
                  caption={TEST_COPY.curveChart}
                  compact
                />
              </div>
              <p className="mt-2 font-mono text-xs">
                {COMPARE_LABELS.graduation}: {formatGraduationSol(preset.graduationLamports)} SOL
              </p>
              <p className="font-mono text-xs">
                {COMPARE_LABELS.feeSchedule}: {preset.feeSummary}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onSelect(preset.id)}
                  className="rounded-full bg-cobalt px-3 py-1.5 text-xs text-white"
                >
                  {active ? TEST_COPY.selected : TEST_COPY.selectCta}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleCompare(preset.id)}
                  className="rounded-full border border-line px-3 py-1.5 text-xs"
                >
                  {compareIds.includes(preset.id) ? "In comparison" : TEST_COPY.compareCta}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {comparePresets.length < 2 ? (
        <p className="text-sm text-ink-muted">{TEST_COPY.compareEmpty}</p>
      ) : (
        <div className="space-y-4 rounded-2xl border border-line bg-surface p-4">
          <h2 className="text-base font-medium">{TEST_COPY.compareCta}</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {comparePresets.map((preset) => (
              <div key={preset.id}>
                <p className="mb-2 text-sm font-medium">{preset.title}</p>
                <CurveChart points={preset.curvePoints} badge={TEST_COPY.preview} caption={TEST_COPY.chartPreviewCaption} />
                <div className="mt-3">
                  <FeeChart points={preset.feePoints} badge={TEST_COPY.preview} />
                </div>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr>
                  <th className="py-2 pr-3 font-medium">{COMPARE_LABELS.preset}</th>
                  {comparePresets.map((preset) => (
                    <th key={preset.id} className="py-2 pr-3 font-medium">
                      {preset.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono">
                <CompareRow label={COMPARE_LABELS.feeSchedule} values={comparePresets.map((item) => item.feeSummary)} />
                <CompareRow
                  label={COMPARE_LABELS.startingFee}
                  values={comparePresets.map((item) => formatFeeBps(item.startingFeeBps))}
                />
                <CompareRow
                  label={COMPARE_LABELS.endingFee}
                  values={comparePresets.map((item) => formatFeeBps(item.endingFeeBps))}
                />
                <CompareRow
                  label={COMPARE_LABELS.feeDuration}
                  values={comparePresets.map((item) =>
                    item.feeDurationSeconds === 0 ? "Fixed" : `${item.feeDurationSeconds} seconds`,
                  )}
                />
                <CompareRow label={COMPARE_LABELS.curveShape} values={comparePresets.map((item) => item.curveShape)} />
                <CompareRow label={COMPARE_LABELS.quoteToken} values={comparePresets.map(() => "Devnet SOL")} />
                <CompareRow label={COMPARE_LABELS.supply} values={comparePresets.map(() => "1,000,000,000")} />
                <CompareRow label={COMPARE_LABELS.decimals} values={comparePresets.map(() => "6")} />
                <CompareRow
                  label={COMPARE_LABELS.graduation}
                  values={comparePresets.map((item) => `${formatGraduationSol(item.graduationLamports)} SOL`)}
                />
                <CompareRow
                  label={COMPARE_LABELS.configAddress}
                  values={comparePresets.map(
                    (item) => configs.find((config) => config.id === item.id)?.address ?? TEST_COPY.configEmpty,
                  )}
                />
              </tbody>
            </table>
          </div>
        </div>
      )}

      <button type="button" onClick={onWhyFees} className="text-sm text-cobalt">
        {TEST_COPY.whyHighFees}
      </button>
      {whyFees && <p className="max-w-3xl text-sm text-ink-muted">{TEST_COPY.whyHighFeesBody}</p>}
    </div>
  );
}

function DeployPanel({
  preview,
  live,
  name,
  ticker,
  description,
  artwork,
  onName,
  onTicker,
  onDescription,
  onArtwork,
}: {
  preview: PresetPreview;
  live: LivePool | null;
  name: string;
  ticker: string;
  description: string;
  artwork: ArtworkId;
  onName: (value: string) => void;
  onTicker: (value: string) => void;
  onDescription: (value: string) => void;
  onArtwork: (value: ArtworkId) => void;
}) {
  return (
    <div className="space-y-4">
      <h1 className="font-serif text-3xl">
        Deploy a test coin
      </h1>
      <p className="text-sm text-ink-muted">{TEST_COPY.afterConnect}</p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_220px]">
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
          <GuardedInput label="Name" value={name} onChange={onName} />
          <GuardedInput label="Ticker" value={ticker} onChange={onTicker} />
          <GuardedInput
            label="Description"
            value={description}
            onChange={(value) => onDescription(value.slice(0, 140))}
            multiline
          />
          <div>
            <p className="text-sm">Artwork</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {ARTWORK_PRESETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onArtwork(item.id)}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    artwork === item.id ? "border-cobalt text-cobalt" : "border-line"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <p className="text-sm text-ink-muted">{preview.detail}</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 text-center">
          <span className="rounded-full bg-vermilion/10 px-2 py-0.5 text-[11px] text-vermilion">
            {live ? TEST_COPY.live : TEST_COPY.preview}
          </span>
          <div className="mt-3 flex justify-center">
            <Coin ticker={ticker} state={live ? "live" : "preview"} name={name} />
          </div>
          <p className="mt-2 text-sm">{name}</p>
          <p className="mt-1 text-xs text-ink-muted">{live ? TEST_COPY.coinLiveCaption : TEST_COPY.coinPreviewCaption}</p>
        </div>
      </div>
      <CurveChart
        points={live?.curvePoints.length ? live.curvePoints : preview.curvePoints}
        badge={live ? TEST_COPY.live : TEST_COPY.preview}
        caption={live ? TEST_COPY.chartLiveCaption : TEST_COPY.chartPreviewCaption}
        currentPrice={live?.priceSol}
        currentQuote={live ? formatLamports(live.quoteReserveLamports) : undefined}
      />
      <FeeChart points={preview.feePoints} badge={live ? TEST_COPY.live : TEST_COPY.preview} />
    </div>
  );
}

function TradeDesk({
  preview,
  live,
  name,
  ticker,
  quote,
}: {
  preview: PresetPreview | null;
  live: LivePool | null;
  name: string;
  ticker: string;
  quote: QuoteView | null;
}) {
  const points = live?.curvePoints.length ? live.curvePoints : (preview?.curvePoints ?? []);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <Coin ticker={live?.symbol || ticker} size={96} state={live ? "live" : "preview"} name={live?.name || name} />
        <div>
          <h1 className="font-serif text-3xl">
            {live?.name || name}
          </h1>
          <p className="text-sm text-ink-muted">{live ? TEST_COPY.coinLiveCaption : TEST_COPY.coinPreviewCaption}</p>
          {live ? (
            <p className="mt-1 font-mono text-sm">
              {TEST_COPY.priceLabel}: {formatPriceSol(live.priceSol)} SOL
            </p>
          ) : (
            <p className="mt-1 text-sm text-ink-muted">{TEST_COPY.tradeBeforeLaunch}</p>
          )}
        </div>
      </div>
      <CurveChart
        points={points}
        badge={live ? (live.analytical ? TEST_COPY.live : TEST_COPY.snapshotBadge) : TEST_COPY.preview}
        caption={
          live
            ? live.analytical
              ? TEST_COPY.chartLiveCaption
              : TEST_COPY.snapshotCaption
            : TEST_COPY.chartPreviewCaption
        }
        currentPrice={live?.priceSol}
        currentQuote={live ? formatLamports(live.quoteReserveLamports) : undefined}
        estimatePrice={quote && live ? live.priceSol : undefined}
      />
      {preview && <FeeChart points={preview.feePoints} badge={live ? TEST_COPY.live : TEST_COPY.preview} />}
      {live && (
        <div>
          <div className="mb-1 flex justify-between text-xs">
            <span>{TEST_COPY.progressLabel}</span>
            <span className="font-mono">
              {formatLamports(live.quoteReserveLamports)} / {formatGraduationSol(live.thresholdLamports)} SOL
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-line">
            <div className="h-full bg-cobalt" style={{ width: `${Math.min(100, live.progress * 100)}%` }} />
          </div>
          <p className="mt-1 text-xs text-ink-faint">{TEST_COPY.progressHelper}</p>
          {live.curveClosed && <p className="mt-2 text-sm text-vermilion">{TEST_COPY.curveClosed}</p>}
        </div>
      )}
    </div>
  );
}

function TradeTicket({
  live,
  tradeSide,
  buyAmount,
  sellAmount,
  quote,
  tokenBalance,
  phase,
  onSide,
  onBuyAmount,
  onSellAmount,
  onTrade,
}: {
  live: LivePool;
  tradeSide: "buy" | "sell";
  buyAmount: string;
  sellAmount: string;
  quote: QuoteView | null;
  tokenBalance: bigint;
  phase: TxPhase;
  onSide: (side: "buy" | "sell") => void;
  onBuyAmount: (value: string) => void;
  onSellAmount: (value: string) => void;
  onTrade: () => void;
}) {
  return (
    <div className="mt-3 space-y-3">
      <p className="text-xs text-ink-muted">{TEST_COPY.tradeHelper}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onSide("buy")}
          className={`rounded-full px-3 py-1 text-xs ${tradeSide === "buy" ? "bg-cobalt text-white" : "border border-line"}`}
        >
          {TEST_COPY.buyTab}
        </button>
        <button
          type="button"
          onClick={() => onSide("sell")}
          className={`rounded-full px-3 py-1 text-xs ${tradeSide === "sell" ? "bg-cobalt text-white" : "border border-line"}`}
        >
          {TEST_COPY.sellTab}
        </button>
      </div>
      <label className="block text-sm">
        {tradeSide === "buy" ? TEST_COPY.buyAmount : TEST_COPY.sellAmount}
        <input
          value={tradeSide === "buy" ? buyAmount : sellAmount}
          onChange={(event) => (tradeSide === "buy" ? onBuyAmount(event.target.value) : onSellAmount(event.target.value))}
          className="mt-1 w-full rounded-lg border border-line px-3 py-2 font-mono"
        />
        <span className="text-xs text-ink-faint">{tradeSide === "buy" ? TEST_COPY.buyUnit : TEST_COPY.sellUnit}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        {tradeSide === "buy"
          ? BUY_CHIPS.map((chip) => (
              <button key={chip} type="button" onClick={() => onBuyAmount(chip)} className="rounded-full border border-line px-2 py-1 text-xs">
                {chip}
              </button>
            ))
          : SELL_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => onSellAmount(formatTokenAmount(percentOf(tokenBalance, chip)).replace(/,/g, ""))}
                className="rounded-full border border-line px-2 py-1 text-xs"
              >
                {chip}%
              </button>
            ))}
      </div>
      {tokenBalance === BigInt(0) && tradeSide === "sell" && <p className="text-xs">{TEST_COPY.noTokens}</p>}
      {live.feeBps > 100 && <p className="text-xs text-vermilion">{TEST_COPY.highFee}</p>}
      {live.feeSecondsLeft !== null && live.feeSecondsLeft > 0 && (
        <p className="text-xs">
          {TEST_COPY.feeNow}: {formatFeeBps(live.feeBps)}. {TEST_COPY.countdownHelper} {live.feeSecondsLeft}s
        </p>
      )}
      <dl className="space-y-2 text-sm">
        <Row
          label={TEST_COPY.quoteLabel}
          value={
            quote
              ? tradeSide === "buy"
                ? `${formatTokenAmount(quote.amountOut)} tokens`
                : formatSol(quote.amountOut)
              : "—"
          }
        />
        <Row label={TEST_COPY.feeLabel} value={quote ? `${formatSol(quote.feeLamports)} · ${formatFeeBps(quote.feeBps)}` : formatFeeBps(live.feeBps)} />
        <Row
          label={TEST_COPY.minReceived}
          value={
            quote
              ? tradeSide === "buy"
                ? `${formatTokenAmount(quote.minimumAmountOut)} tokens`
                : formatSol(quote.minimumAmountOut)
              : "—"
          }
        />
        <Row label={TEST_COPY.priceImpact} value={quote?.priceImpactBps != null ? `${quote.priceImpactBps} bps` : "—"} />
        <Row label={TEST_COPY.slippageLabel} value={TEST_COPY.slippageValue} />
        <Row label={TEST_COPY.creatorFee} value={formatSol(live.creatorFeesLamports, 9)} />
      </dl>
      <p className="text-xs text-ink-faint">{TEST_COPY.quoteHelper}</p>
      <p className="text-xs text-ink-faint">{TEST_COPY.refreshQuote}</p>
      <p className="text-xs text-ink-faint">{TEST_COPY.roundTrip}</p>
      <button
        type="button"
        disabled={live.curveClosed || phase === "approve" || phase === "confirming"}
        onClick={onTrade}
        className="w-full rounded-full bg-cobalt px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
      >
        {tradeSide === "buy" ? TEST_COPY.buyCta : TEST_COPY.sellCta}
      </button>
      <PhaseStrip phase={phase} />
      <p className="text-xs text-ink-faint">{TEST_COPY.freeTradeFooter}</p>
    </div>
  );
}

function PhaseStrip({ phase }: { phase: TxPhase }) {
  if (phase === "idle" || phase === "error") return null;
  const label =
    phase === "review"
      ? TEST_COPY.review
      : phase === "approve"
        ? TEST_COPY.approve
        : phase === "confirming"
          ? TEST_COPY.confirming
          : TEST_COPY.confirmed;
  return <p className="text-xs text-ink-muted">{label}</p>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-right font-mono text-xs">{value}</dd>
    </div>
  );
}

function CompareRow({ label, values }: { label: string; values: string[] }) {
  return (
    <tr className="border-t border-line">
      <th className="py-2 pr-3 text-left font-medium">{label}</th>
      {values.map((value, index) => (
        <td key={`${label}-${index}`} className="py-2 pr-3 align-top">
          {value}
        </td>
      ))}
    </tr>
  );
}

function kindFromAction(action: string): TransactionKind | undefined {
  const value = action.toLowerCase();
  if (value === "launch" || value === "buy" || value === "sell" || value === "fund") {
    return value;
  }
  return undefined;
}

function actionFromKind(kind: TransactionKind, title?: string): string {
  if (title) return title;
  if (kind === "launch") return "Launch";
  if (kind === "buy") return "Buy";
  if (kind === "sell") return "Sell";
  if (kind === "fund") return "Fund";
  return kind;
}

function receiptStatus(status: HistoryRow["status"]): Receipt["status"] {
  if (status === "confirmed" || status === "failed" || status === "pending") return status;
  return "failed";
}

function mergeHistoryReceipts(history: HistoryRow[], local: Receipt[]): Receipt[] {
  const localBySignature = new Map(local.map((row) => [row.signature, row]));
  const seen = new Set<string>();
  const merged: Receipt[] = [];
  for (const row of local) {
    if (history.some((item) => item.signature === row.signature)) continue;
    merged.push(row);
    seen.add(row.signature);
  }
  for (const item of history) {
    if (seen.has(item.signature)) continue;
    const existing = localBySignature.get(item.signature);
    merged.push(
      existing ?? {
        id: item.id,
        time: item.createdAt ? new Date(item.createdAt).toLocaleTimeString() : "—",
        action: actionFromKind(item.kind, item.title),
        sol: "—",
        tokens: "—",
        fee: "—",
        status: receiptStatus(item.status),
        signature: item.signature,
      },
    );
    seen.add(item.signature);
  }
  return merged;
}
