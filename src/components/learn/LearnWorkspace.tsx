"use client";

/**
 * Drydock Learn workspace.
 *
 * Wallet connection, session, and guarded address input come from
 * `@/lib/wallet/client` and the Wallet components. Session signing happens at
 * funding or first launch, not at connect. Launch, buy, sell, send, quotes,
 * coin reads, and confirmation use the chain APIs. This file does not edit
 * those owners' paths.
 *
 * Wallet snapshot: GET /api/wallet after the session exists. SOL can still
 * fall back to GET /api/auth/balance before the session.
 * History comes from GET /api/history after the wallet session is confirmed.
 * Transaction details open in InspectorDrawer.
 *
 * TODO(shell): consume top bar, tokens, and fonts from `src/components/shell/`
 * when Shell lands. Until then this workspace draws its own chrome.
 */

import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { InspectorDrawer } from "@/components/inspector";
import { ConfirmWallet } from "@/components/wallet/ConfirmWallet";
import { ConnectPhantom } from "@/components/wallet/ConnectPhantom";
import { GuardedInput } from "@/components/wallet/GuardedInput";
import {
  type Coin,
  type HealthStatus,
  type HistoryItem,
  type LearnPresetId,
  type TransactionKind,
} from "@/lib/contract";
import type { LabelContext } from "@/lib/inspect/types";
import { base64ToBytes, bytesToBase64 } from "@/lib/wallet/bytes";
import {
  disconnectPhantom,
  fetchDevnetBalance,
  fetchSession,
  signDevnetTransaction,
  subscribeWallet,
} from "@/lib/wallet/client";
import { WalletClientError, isUserCancel } from "@/lib/wallet/errors";
import {
  getCoin,
  getConfigs,
  getFaucet,
  getHealth,
  getHistory,
  getTx,
  getWallet,
  historyItems,
  postFaucet,
  postQuote,
  prepareTx,
  submitTx,
  type CoinMarket,
  type LiveQuote,
  type PracticeRecipient,
  type WalletSnapshot,
} from "./api";
import { ARTWORK_PRESETS } from "./artwork";
import { Coin as CoinMark } from "./Coin";
import { CurveChart, previewCurvePoints } from "./CurveChart";
import {
  feeBpsLabel,
  formatLamports,
  formatLamportsExact,
  formatTokenAmount,
  isLikelyPublicKey,
  parseSolToLamports,
  parseTokenToBaseUnits,
  percentOf,
  shortenAddress,
  utf8ByteLength,
} from "./format";
import { LessonRail, type LessonStepId } from "./LessonRail";
import styles from "./learn.module.css";
import { Receipt, type ReceiptModel } from "./Receipt";
import {
  SAMPLE_ALEX,
  SAMPLE_BALANCES,
  SAMPLE_COIN,
  SAMPLE_HISTORY,
  SAMPLE_SAM,
  SAMPLE_WALLET,
} from "./sample";
import { readTokenAmount } from "./token-balance";

type View = "lesson" | "coins" | "history";
type TxPhase = "idle" | "review" | "approve" | "confirming" | "confirmed";

const CONTINUE_LAMPORTS = BigInt("50000000");
const PREVIEW_CURVE = previewCurvePoints();

const QUIZ = [
  {
    id: "q1",
    prompt: "After launching, who held the initial token supply?",
    answer: "The Meteora pool.",
    choices: ["You", "Alex", "The Meteora pool."],
  },
  {
    id: "q2",
    prompt: "Why did the first transfer to Alex cost more than a later transfer?",
    answer: "It created Alex's token account.",
    choices: [
      "It created Alex's token account.",
      "The network was congested.",
      "The curve fee doubled.",
    ],
  },
  {
    id: "q3",
    prompt: "What happens when the curve reaches its threshold?",
    answer: "Curve trading stops and the pool can migrate to Meteora DAMM v2.",
    choices: [
      "Curve trading stops and the pool can migrate to Meteora DAMM v2.",
      "Tokens are burned.",
      "Minting ends.",
    ],
  },
] as const;

export function LearnWorkspace({ sample }: { sample: boolean }) {
  const [view, setView] = useState<View>("lesson");
  const [step, setStep] = useState<LessonStepId>("connect");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [faucetAvailable, setFaucetAvailable] = useState<boolean | null>(null);
  const [wallet, setWallet] = useState<string | null>(sample ? SAMPLE_WALLET : null);
  const [sessionReady, setSessionReady] = useState(sample);
  const [solLamports, setSolLamports] = useState<string | null>(
    sample ? SAMPLE_BALANCES.solLamports : null,
  );
  const [tokenAmount, setTokenAmount] = useState(sample ? SAMPLE_BALANCES.tokenBaseUnits : "0");
  const [recipients, setRecipients] = useState<PracticeRecipient[]>(
    sample
      ? [
          { label: "Alex", address: SAMPLE_ALEX },
          { label: "Sam", address: SAMPLE_SAM },
        ]
      : [],
  );
  const [recipientTokens, setRecipientTokens] = useState<Record<string, string>>({
    Alex: "0",
    Sam: "0",
  });
  const [coins, setCoins] = useState<Coin[]>(sample ? [SAMPLE_COIN] : []);
  const [coin, setCoin] = useState<Coin | null>(sample ? SAMPLE_COIN : null);
  const [history, setHistory] = useState<HistoryItem[]>(sample ? SAMPLE_HISTORY : []);
  const [quoteReserve, setQuoteReserve] = useState(sample ? SAMPLE_BALANCES.quoteReserveLamports : "0");
  const [price, setPrice] = useState<string | null>(sample ? SAMPLE_BALANCES.priceSol : null);
  const [feeBps, setFeeBps] = useState<number | null>(sample ? 100 : null);
  const [creatorFees, setCreatorFees] = useState(sample ? SAMPLE_BALANCES.creatorFeesLamports : "0");
  const [liveCurve, setLiveCurve] = useState(PREVIEW_CURVE);
  const [curveFromChain, setCurveFromChain] = useState(false);
  const [priceSnapshots, setPriceSnapshots] = useState<number[]>([]);
  const [lifecycle, setLifecycle] = useState<"trading" | "completed" | "migrated" | "missing" | null>(null);
  const [migrationThreshold, setMigrationThreshold] = useState("200000000");
  const [launchCost, setLaunchCost] = useState<string | null>(null);
  const [name, setName] = useState(sample ? "Sample Coin" : "");
  const [ticker, setTicker] = useState(sample ? "SAMP" : "");
  const [description, setDescription] = useState(sample ? "Sample coin. Not launched." : "");
  const [artworkId, setArtworkId] = useState("01");
  const [presetId, setPresetId] = useState<LearnPresetId>("simple");
  const [showFeeWhy, setShowFeeWhy] = useState(false);
  const [buySol, setBuySol] = useState("0.01");
  const [quote, setQuote] = useState<LiveQuote | null>(null);
  const [sendTarget, setSendTarget] = useState<"Alex" | "Sam" | "friend">("Alex");
  const [friendAddress, setFriendAddress] = useState("");
  const [sendAmount, setSendAmount] = useState("");
  const [sellAmount, setSellAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [waitNote, setWaitNote] = useState<string | null>(null);
  const [txPhase, setTxPhase] = useState<TxPhase>("idle");
  const [receipt, setReceipt] = useState<ReceiptModel | null>(null);
  const [inspectSig, setInspectSig] = useState<string | null>(null);
  const [inspectKind, setInspectKind] = useState<TransactionKind | undefined>(undefined);
  const [copied, setCopied] = useState<string | null>(null);
  const [quiz, setQuiz] = useState<Record<string, string>>({});
  const [freePlay, setFreePlay] = useState<"buy" | "sell">("sell");
  const mintSecret = useRef<Uint8Array | null>(null);
  const receiptRef = useRef<HTMLDivElement | null>(null);

  const labelContext = useMemo<LabelContext>(
    () => ({
      you: wallet,
      alex: recipients.find((item) => item.label === "Alex")?.address ?? null,
      sam: recipients.find((item) => item.label === "Sam")?.address ?? null,
      classmate: friendAddress.trim() || null,
      mint: coin?.mint ?? null,
      ticker: coin?.symbol ?? ticker,
    }),
    [coin?.mint, coin?.symbol, friendAddress, recipients, ticker, wallet],
  );

  function openInspect(signature: string) {
    setInspectSig(signature);
    setInspectKind(history.find((item) => item.signature === signature)?.kind);
  }

  const completed = useMemo(() => {
    if (sample) {
      return {
        connect: true,
        fund: true,
        launch: true,
        buy: true,
        send: step === "sell" || step === "finish",
        sell: step === "finish",
        finish: false,
      };
    }
    const launched = Boolean(coin && coin.status === "confirmed");
    const bought = launched && BigInt(tokenAmount || "0") > BigInt(0);
    const sent = history.some((item) => item.kind === "transfer" && item.status === "confirmed");
    const sold = history.some((item) => item.kind === "sell" && item.status === "confirmed");
    return {
      connect: Boolean(wallet),
      fund: Boolean(wallet) && solLamports != null && BigInt(solLamports) >= CONTINUE_LAMPORTS,
      launch: launched,
      buy: bought,
      send: sent,
      sell: sold,
      finish: sold,
    };
  }, [coin, history, sample, solLamports, step, tokenAmount, wallet]);

  const unlocked = useMemo(() => {
    if (sample) {
      return {
        connect: true,
        fund: true,
        launch: true,
        buy: true,
        send: true,
        sell: true,
        finish: true,
      };
    }
    return {
      connect: true,
      fund: completed.connect,
      launch: completed.fund || (solLamports != null && BigInt(solLamports) >= CONTINUE_LAMPORTS),
      buy: completed.launch,
      send: completed.buy,
      sell: completed.send,
      finish: completed.sell,
    };
  }, [completed, sample, solLamports]);

  const refreshHealth = useCallback(async () => {
    const result = await getHealth();
    if (result.ok) setHealth(result.data);
    const faucet = await getFaucet();
    if (faucet.ok) setFaucetAvailable(faucet.data.available);
  }, []);

  const refreshHistory = useCallback(async () => {
    if (sample || !sessionReady) return;
    const result = await getHistory();
    if (result.ok) setHistory(historyItems(result));
  }, [sample, sessionReady]);

  const refreshWallet = useCallback(async () => {
    if (sample || !wallet) return;
    const snapshot = await getWallet();
    if (snapshot.ok) {
      applySnapshot(snapshot.data);
      await refreshHistory();
      return;
    }
    try {
      const lamports = await fetchDevnetBalance(wallet);
      setSolLamports(lamports);
    } catch {
      setError("Solana is slow to respond. Reconnecting.");
    }
    await refreshHistory();
  }, [refreshHistory, sample, wallet]);

  function applySnapshot(data: WalletSnapshot) {
    setSolLamports(data.solLamports);
    setCoins(data.coins ?? []);
    const active = data.coins?.find((item) => item.status === "confirmed") ?? data.coins?.[0] ?? null;
    if (active) setCoin(active);
    const mint = active?.mint;
    const token = data.tokenBalances?.find((item) => item.mint === mint);
    if (token) setTokenAmount(token.amount);
    if (data.practiceRecipients?.length) setRecipients(data.practiceRecipients);
    if (data.history?.length) setHistory(data.history);
  }

  const applyMarket = useCallback((market: CoinMarket) => {
    if (market.coin) {
      setCoin(market.coin);
      setCoins((items) => {
        const next = items.filter((item) => item.mint !== market.coin?.mint);
        return market.coin ? [market.coin, ...next] : next;
      });
    } else if (market.mint && market.pool) {
      setCoin((current) =>
        current && current.mint === market.mint
          ? {
              ...current,
              pool: market.pool,
              config: market.config || current.config,
              creator: market.creator || current.creator,
              name: market.name || current.name,
              symbol: market.symbol || current.symbol,
              description: market.description ?? current.description,
              artworkPreset: market.artworkPreset || current.artworkPreset,
              presetId: market.presetId || current.presetId,
              status: market.lifecycle === "missing" ? "missing" : current.status,
            }
          : current,
      );
    }
    if (market.quoteReserve) setQuoteReserve(market.quoteReserve);
    if (market.priceSol) {
      setPrice(market.priceSol);
      const numeric = Number(market.priceSol);
      if (Number.isFinite(numeric)) {
        setPriceSnapshots((points) => [...points, numeric].slice(-32));
      }
    }
    if (typeof market.feeBps === "number") setFeeBps(market.feeBps);
    if (market.fees?.creatorUnclaimedQuoteFee) setCreatorFees(market.fees.creatorUnclaimedQuoteFee);
    else if (market.fees?.creatorTotalQuoteFee) setCreatorFees(market.fees.creatorTotalQuoteFee);
    if (market.migrationQuoteThreshold) setMigrationThreshold(market.migrationQuoteThreshold);
    if (market.lifecycle) setLifecycle(market.lifecycle);
    if (market.history?.length) {
      setHistory((items) => mergeHistory(items, market.history ?? [], wallet));
    }
  }, [wallet]);

  const refreshCoin = useCallback(async () => {
    if (sample || !coin?.mint) return;
    const result = await getCoin(coin.mint);
    if (!result.ok) {
      if (!result.unavailable) setWaitNote(result.error);
      return;
    }
    applyMarket(result.data);
    if (wallet) {
      try {
        setTokenAmount(await readTokenAmount(wallet, coin.mint));
        const nextRecipientTokens: Record<string, string> = {};
        for (const recipient of recipients) {
          nextRecipientTokens[recipient.label] = await readTokenAmount(recipient.address, coin.mint);
        }
        setRecipientTokens((current) => ({ ...current, ...nextRecipientTokens }));
      } catch {
        setError("Solana is slow to respond. Reconnecting.");
      }
    }
  }, [applyMarket, coin?.mint, recipients, sample, wallet]);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    if (sample) return;
    return subscribeWallet((account) => {
      setWallet(account?.address ?? null);
      if (!account) {
        setSolLamports(null);
        setSessionReady(false);
        setHistory([]);
      }
    });
  }, [sample]);

  useEffect(() => {
    if (sample) return;
    void fetchSession()
      .then((session) => {
        if (session) setSessionReady(true);
      })
      .catch(() => undefined);
  }, [sample]);

  useEffect(() => {
    if (sample || !wallet || coin) return;
    const stored = sessionStorage.getItem(`drydock-learn-mint:${wallet}`);
    if (!stored) return;
    void getCoin(stored).then((result) => {
      if (result.ok) applyMarket(result.data);
    });
  }, [applyMarket, coin, sample, wallet]);

  useEffect(() => {
    if (sample || !sessionReady) return;
    void refreshHistory();
  }, [refreshHistory, sample, sessionReady]);

  useEffect(() => {
    if (sample || !wallet) return;
    void refreshWallet();
    const id = window.setInterval(() => {
      if (document.hidden) return;
      void refreshWallet();
      void refreshCoin();
    }, 6000);
    return () => window.clearInterval(id);
  }, [refreshCoin, refreshWallet, sample, wallet]);

  useEffect(() => {
    if (priceSnapshots.length < 2) return;
    const maxY = Math.max(...priceSnapshots, 1e-18);
    const minY = Math.min(...priceSnapshots);
    const span = Math.max(maxY - minY, maxY * 0.05, 1e-18);
    setLiveCurve(
      priceSnapshots.map((value, index) => ({
        x: index / (priceSnapshots.length - 1),
        y: (value - minY) / span,
      })),
    );
    setCurveFromChain(true);
  }, [priceSnapshots]);

  useEffect(() => {
    if (receipt) receiptRef.current?.focus();
  }, [receipt]);

  useEffect(() => {
    if (sample || !coin || (step !== "buy" && step !== "sell" && step !== "finish")) return;
    const buying =
      step === "buy" || ((step === "sell" || step === "finish") && freePlay === "buy");
    const amountIn = buying
      ? parseSolToLamports(buySol)
      : sellAmount
        ? parseTokenToBaseUnits(sellAmount)
        : percentOf(tokenAmount, BigInt(25));
    if (!amountIn || !coin.mint) return;
    let cancelled = false;
    async function loadQuote() {
      const result = await postQuote({
        mint: coin!.mint,
        side: buying ? "buy" : "sell",
        amountIn: amountIn!,
        slippageBps: 100,
      });
      if (cancelled) return;
      if (result.ok) {
        setQuote(result.data);
        setWaitNote(null);
        if (result.data.lifecycle) setLifecycle(result.data.lifecycle);
        if (typeof result.data.feeBps === "number") setFeeBps(result.data.feeBps);
      } else {
        setQuote(null);
        setWaitNote(result.unavailable ? "Live quotes are unavailable." : result.error);
      }
    }
    void loadQuote();
    const id = window.setInterval(() => {
      if (!document.hidden) void loadQuote();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [buySol, coin, freePlay, sample, sellAmount, step, tokenAmount]);

  async function copyText(value: string, label: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied(null), 1500);
  }

  function requireSession(): boolean {
    if (sample || sessionReady) return true;
    setError("Confirm this wallet first. Phantom will ask you to sign a message. This does not transfer funds.");
    return false;
  }

  function onSessionConfirmed() {
    setSessionReady(true);
    setError(null);
    setReceipt({
      title: "Wallet confirmed",
      body: "You signed a message. No funds moved.",
    });
    void refreshWallet();
  }

  async function runPrepared(
    body: Record<string, unknown>,
    nextReceipt: ReceiptModel,
    partialMint: boolean,
  ) {
    setError(null);
    setTxPhase("review");
    const prepared = await prepareTx(body);
    if (!prepared.ok) {
      setTxPhase("idle");
      mintSecret.current = null;
      if (prepared.unavailable) {
        setError("Launch and trade preparation is unavailable.");
      } else if (prepared.status === 401) {
        setSessionReady(false);
        setError("Confirm this wallet first. Phantom will ask you to sign a message. This does not transfer funds.");
      } else {
        setWaitNote(prepared.error);
        if (prepared.code !== "configs_missing") setError(prepared.error);
      }
      return;
    }
    if (prepared.data.preview?.estimatedFeeLamports) {
      setLaunchCost(prepared.data.preview.estimatedFeeLamports);
    }
    if (prepared.data.preview?.summary) {
      setWaitNote(prepared.data.preview.summary);
    }
    setTxPhase("approve");
    try {
      let unsigned = base64ToBytes(prepared.data.transactionBase64);
      if (partialMint && mintSecret.current) {
        const transaction = Transaction.from(unsigned);
        transaction.partialSign(Keypair.fromSecretKey(mintSecret.current));
        unsigned = transaction.serialize({ requireAllSignatures: false, verifySignatures: false });
      }
      const signedBytes = await signDevnetTransaction(unsigned);
      const signed = bytesToBase64(signedBytes);
      setTxPhase("confirming");
      const submitted = await submitTx({
        preparedId: prepared.data.id,
        signedTransactionBase64: signed,
      });
      if (!submitted.ok) {
        setTxPhase("idle");
        mintSecret.current = null;
        setError(submitted.unavailable ? "Transaction submit is unavailable." : submitted.error);
        return;
      }
      const signature = submitted.data.signature;
      const outcome = await pollSignature(signature);
      if (outcome !== "confirmed") {
        setTxPhase("idle");
        mintSecret.current = null;
        setReceipt({
          title: outcome === "failed" ? "Transaction failed" : "Still confirming",
          body:
            outcome === "failed"
              ? "This transaction landed and failed. A network fee may still have been charged. The lesson did not advance."
              : "Solana has not confirmed this transaction yet. Refresh later. The lesson did not advance.",
          signature,
          failed: outcome === "failed",
        });
        return;
      }
      mintSecret.current = null;
      setTxPhase("confirmed");
      setWaitNote(null);
      setReceipt({ ...nextReceipt, signature });
      const mint = prepared.data.mint ?? coin?.mint ?? null;
      const coinId = prepared.data.coinId ?? coin?.id ?? null;
      setHistory((items) => [
        {
          id: signature,
          wallet: wallet ?? "",
          kind: (body.kind as HistoryItem["kind"]) ?? "launch",
          coinId,
          mint,
          signature,
          status: "confirmed",
          createdAt: new Date().toISOString(),
        },
        ...items,
      ]);
      if (body.kind === "launch" && mint && wallet) {
        sessionStorage.setItem(`drydock-learn-mint:${wallet}`, mint);
        const market = await getCoin(mint);
        if (market.ok) {
          applyMarket(market.data);
        } else {
          setCoin({
            id: coinId ?? mint,
            mint,
            pool: prepared.data.pool ?? "",
            config: "",
            creator: wallet,
            name,
            symbol: ticker,
            description,
            artworkPreset: artworkId,
            presetId,
            launchSignature: signature,
            status: "confirmed",
            createdAt: new Date().toISOString(),
          });
        }
      }
      await refreshWallet();
      await refreshHistory();
      if (mint) {
        const market = await getCoin(mint);
        if (market.ok) applyMarket(market.data);
        if (wallet) {
          try {
            setTokenAmount(await readTokenAmount(wallet, mint));
          } catch {
            setError("Solana is slow to respond. Reconnecting.");
          }
        }
      } else {
        await refreshCoin();
      }
    } catch (caught) {
      setTxPhase("idle");
      mintSecret.current = null;
      setError(
        isUserCancel(caught) || (caught instanceof WalletClientError && caught.code === "cancel")
          ? "You canceled in Phantom. Nothing was sent."
          : caught instanceof WalletClientError
            ? caught.message
            : "Transaction failed.",
      );
    }
  }

  async function pollSignature(signature: string): Promise<"confirmed" | "failed" | "pending"> {
    for (let i = 0; i < 30; i += 1) {
      const result = await getTx(signature);
      if (result.ok) {
        if (result.data.status === "confirmed") return "confirmed";
        if (result.data.status === "failed") return "failed";
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
    }
    return "pending";
  }

  function onWalletConnected(address: string) {
    setWallet(address);
    setError(null);
    setReceipt({
      title: "Phantom connected",
      body: "Your public address is shared. Nothing moved.",
      nextLabel: "Next: Get test SOL",
    });
  }

  async function onFund() {
    if (sample) {
      setReceipt({
        title: "Test SOL received",
        body: "Sample. 0.1 test SOL arrived in your wallet. Devnet data. No real-world value.",
        nextLabel: "Next: Launch",
        signature: SAMPLE_HISTORY[0]?.signature,
      });
      return;
    }
    if (!requireSession() || !wallet) return;
    setTxPhase("confirming");
    const grant = await postFaucet();
    if (!grant.ok) {
      setTxPhase("idle");
      setError(grant.unavailable ? "The test SOL faucet is unavailable." : grant.error);
      await refreshHealth();
      return;
    }
    if (grant.data.status !== "confirmed" && grant.data.signature) {
      const faucet = await getFaucet();
      if (!faucet.ok || faucet.data.grant?.status !== "confirmed") {
        setTxPhase("confirming");
      }
    }
    if (grant.data.status === "failed") {
      setTxPhase("idle");
      setError("This transaction landed and failed. A network fee may still have been charged. The lesson did not advance.");
      return;
    }
    await refreshWallet();
    await refreshHistory();
    await refreshHealth();
    setTxPhase("confirmed");
    setReceipt({
      title: "Test SOL received",
      body: grant.data.message ?? "0.1 test SOL arrived in your wallet. Devnet data. No real-world value.",
      nextLabel: "Next: Launch",
      signature: grant.data.signature,
    });
  }

  async function onLaunch() {
    setError(null);
    if (utf8ByteLength(name) < 1 || utf8ByteLength(name) > 24) {
      setError("Name. Required. 1–24 characters.");
      return;
    }
    if (!/^[A-Z0-9]{2,8}$/.test(ticker)) {
      setError("Ticker. Required. 2–8 letters or numbers.");
      return;
    }
    if (sample) {
      setCoin(SAMPLE_COIN);
      setReceipt({
        title: "Coin launched",
        body: "Sample. The mint and the Meteora pool are live on devnet. The pool holds the initial supply. You do not hold spendable tokens yet.",
        nextLabel: "Next: Buy",
        signature: SAMPLE_COIN.launchSignature,
      });
      return;
    }
    if (!requireSession() || !wallet) return;
    const mint = Keypair.generate();
    mintSecret.current = mint.secretKey;
    await runPrepared(
      {
        kind: "launch",
        wallet,
        name,
        symbol: ticker,
        description,
        artworkPreset: artworkId,
        presetId,
        mint: mint.publicKey.toBase58(),
      },
      {
        title: "Coin launched",
        body: "The mint and the Meteora pool are live on devnet. The pool holds the initial supply. You do not hold spendable tokens yet.",
        nextLabel: "Next: Buy",
      },
      true,
    );
  }

  async function onBuy() {
    const lamports = parseSolToLamports(buySol);
    if (!lamports) {
      setError("Enter an amount in test SOL.");
      return;
    }
    if (sample) {
      setTokenAmount("1000000");
      setReceipt({
        title: "Buy confirmed",
        body: "Sample. You paid test SOL. You received tokens. The price moved up the curve.",
        nextLabel: "Next: Send",
        signature: SAMPLE_HISTORY[2]?.signature,
      });
      return;
    }
    if (!requireSession() || !wallet || !coin) return;
    await runPrepared(
      { kind: "buy", wallet, mint: coin.mint, amountIn: lamports, slippageBps: 100 },
      {
        title: "Buy confirmed",
        body: "You paid test SOL. You received tokens. The price moved up the curve.",
        nextLabel: "Next: Send",
      },
      false,
    );
  }

  function validateRecipient(address: string): string | null {
    if (!isLikelyPublicKey(address)) return "Enter a public address.";
    try {
      const key = new PublicKey(address);
      if (key.equals(PublicKey.default)) return "That address is not valid.";
      if (wallet && key.toBase58() === wallet) return "You cannot send to this wallet.";
      if (coin && key.toBase58() === coin.mint) return "You cannot send to the token mint.";
    } catch {
      return "That address is not valid.";
    }
    return null;
  }

  async function onSend() {
    const recipient =
      sendTarget === "friend"
        ? friendAddress.trim()
        : recipients.find((item) => item.label === sendTarget)?.address ?? "";
    const problem = validateRecipient(recipient);
    if (problem) {
      setError(problem);
      return;
    }
    const amount = sendAmount ? parseTokenToBaseUnits(sendAmount) : percentOf(tokenAmount, BigInt(25));
    if (!amount || BigInt(amount) <= BigInt(0)) {
      setError("Buy tokens before sending.");
      return;
    }
    if (sample) {
      setRecipientTokens((current) => ({ ...current, [sendTarget === "Sam" ? "Sam" : "Alex"]: amount }));
      setTokenAmount((BigInt(tokenAmount) - BigInt(amount)).toString());
      setReceipt({
        title: "Tokens sent",
        body: "Sample. Tokens moved to the recipient. Balances updated from chain.",
        nextLabel: "Next: Sell",
      });
      return;
    }
    if (!requireSession() || !wallet || !coin) return;
    await runPrepared(
      { kind: "transfer", wallet, mint: coin.mint, recipient, amount },
      {
        title: "Tokens sent",
        body: "Tokens moved to the recipient. Balances updated from chain.",
        nextLabel: "Next: Sell",
      },
      false,
    );
  }

  async function onSell() {
    const amount = sellAmount ? parseTokenToBaseUnits(sellAmount) : percentOf(tokenAmount, BigInt(25));
    if (!amount || BigInt(amount) <= BigInt(0)) {
      setError("No tokens to sell.");
      return;
    }
    if (sample) {
      setReceipt({
        title: "Sell confirmed",
        body: "Sample. You sold tokens. Test SOL returned. The price moved down the curve. A fee was charged.",
        nextLabel: "Next: Finish",
      });
      return;
    }
    if (!requireSession() || !wallet || !coin) return;
    await runPrepared(
      { kind: "sell", wallet, mint: coin.mint, amountIn: amount, slippageBps: 100 },
      {
        title: "Sell confirmed",
        body: "You sold tokens. Test SOL returned. The price moved down the curve. A fee was charged.",
        nextLabel: "Next: Finish",
      },
      false,
    );
  }

  function goNextFromReceipt() {
    if (!receipt?.nextLabel) return;
    if (receipt.nextLabel.includes("Get test SOL")) setStep("fund");
    else if (receipt.nextLabel.includes("Launch")) setStep("launch");
    else if (receipt.nextLabel.includes("Buy")) setStep("buy");
    else if (receipt.nextLabel.includes("Send")) setStep("send");
    else if (receipt.nextLabel.includes("Sell")) setStep("sell");
    else if (receipt.nextLabel.includes("Finish")) setStep("finish");
  }

  const launched = Boolean(coin && (sample || coin.status === "confirmed"));
  const showPreview = !launched && (step === "connect" || step === "fund" || step === "launch");
  const threshold = BigInt(migrationThreshold || "200000000");
  const graduationPct = Math.min(
    100,
    threshold > BigInt(0) ? Number((BigInt(quoteReserve || "0") * BigInt(10000)) / threshold) / 100 : 0,
  );
  const curveTradingOpen = sample || lifecycle == null || lifecycle === "trading";
  const defaultSend = percentOf(tokenAmount || "0", BigInt(25));
  const defaultSell = percentOf(tokenAmount || "0", BigInt(25));
  const highAntiSniper = presetId === "anti-sniper" && (feeBps ?? 2000) > 100;
  const canContinueFunded = solLamports != null && BigInt(solLamports) >= CONTINUE_LAMPORTS;
  const treasuryEmpty = faucetAvailable === false || (faucetAvailable == null && health ? !health.faucetAvailable : false);

  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#lesson-panel">
        Skip to lesson
      </a>
      <header className={styles.topbar}>
        <Link href="/" className={styles.wordmark}>
          Drydock
        </Link>
        <nav className={styles.nav} aria-label="Workspace">
          <button type="button" aria-current={view === "lesson" ? "page" : undefined} onClick={() => setView("lesson")}>
            Lesson
          </button>
          <button type="button" aria-current={view === "coins" ? "page" : undefined} onClick={() => setView("coins")}>
            My coins
          </button>
          <button type="button" aria-current={view === "history" ? "page" : undefined} onClick={() => setView("history")}>
            History
          </button>
        </nav>
        <span className={styles.spacer} />
        <span className={styles.badge}>Solana Devnet · Test money</span>
        {wallet && solLamports != null ? (
          <span className={styles.mono} aria-label={`Devnet SOL balance ${formatLamports(solLamports)} SOL`}>
            {sample ? "Sample · " : ""}
            {formatLamports(solLamports)} SOL
          </span>
        ) : null}
        {wallet ? (
          <span className={styles.row}>
            <span className={styles.mono}>{shortenAddress(wallet)}</span>
            <button type="button" className={styles.secondary} onClick={() => void copyText(wallet, "address")}>
              {copied === "address" ? "Copied" : "Copy address"}
            </button>
            {!sample ? (
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  void disconnectPhantom();
                  setWallet(null);
                  setSolLamports(null);
                  setSessionReady(false);
                  setStep("connect");
                }}
              >
                Disconnect
              </button>
            ) : null}
          </span>
        ) : (
          <span className={styles.muted}>Phantom</span>
        )}
      </header>

      {sample ? (
        <p className={styles.sampleBanner}>
          Sample lesson. Read-only preview. No wallet required.{" "}
          <Link href="/learn">Start the lesson</Link>
        </p>
      ) : null}

      <div className={styles.shell}>
        <LessonRail current={step} completed={completed} unlocked={unlocked} onSelect={setStep} />

        <div className={styles.centerCol}>
          <section id="lesson-panel" className={styles.panel} tabIndex={-1}>
            {view === "coins" ? (
              <CoinsView coins={coins} sample={sample} onOpen={(item) => { setCoin(item); setView("lesson"); }} />
            ) : null}
            {view === "history" ? (
              <HistoryView items={history} sample={sample} onInspect={openInspect} />
            ) : null}
            {view === "lesson" && step === "connect" ? (
              sample ? (
                <ConnectPanel wallet={wallet} solLamports={solLamports} />
              ) : (
                <ConnectPhantom
                  onConnected={(connected) => onWalletConnected(connected.address)}
                  onDisconnected={() => {
                    setWallet(null);
                    setSolLamports(null);
                    setSessionReady(false);
                  }}
                />
              )
            ) : null}
            {view === "lesson" && (step === "fund" || (step === "launch" && !launched)) && !sample && wallet && !sessionReady ? (
              <ConfirmWallet onConfirmed={() => onSessionConfirmed()} />
            ) : null}
            {view === "lesson" && step === "fund" ? (
              <FundPanel
                sample={sample}
                wallet={wallet}
                solLamports={solLamports}
                treasuryEmpty={treasuryEmpty}
                canContinue={canContinueFunded}
                onCopy={() => wallet && void copyText(wallet, "address")}
                onRefresh={() => void refreshWallet()}
                onContinue={() => setStep("launch")}
              />
            ) : null}
            {view === "lesson" && step === "launch" && !launched ? (
              <LaunchForm
                sample={sample}
                name={name}
                ticker={ticker}
                description={description}
                artworkId={artworkId}
                presetId={presetId}
                showFeeWhy={showFeeWhy}
                onName={setName}
                onTicker={(value) => setTicker(value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
                onDescription={(value) => setDescription(value.slice(0, 140))}
                onArtwork={setArtworkId}
                onPreset={setPresetId}
                onToggleWhy={() => setShowFeeWhy((value) => !value)}
              />
            ) : null}
            {view === "lesson" && launched && step !== "finish" ? (
              <CoinDesk
                sample={sample}
                coin={coin!}
                launched={launched}
                curve={sample || !curveFromChain ? PREVIEW_CURVE : liveCurve}
                price={price}
                quoteReserve={quoteReserve}
                graduationPct={graduationPct}
                tokenAmount={tokenAmount}
                solLamports={solLamports}
                recipients={recipients}
                recipientTokens={recipientTokens}
                preview={!launched || !curveFromChain}
                lifecycle={lifecycle}
              />
            ) : null}
            {view === "lesson" && step === "launch" && launched ? (
              <p className={styles.lesson}>
                Launching did not put spendable tokens in your wallet. The pool holds the supply. Next, buy some.
              </p>
            ) : null}
            {view === "lesson" && step === "buy" ? (
              <p className={styles.lesson}>
                You paid devnet SOL into the pool and received tokens. Buying moves the price up the curve. The price is
                set by the curve, not by a person accepting your order.
              </p>
            ) : null}
            {view === "lesson" && step === "send" ? (
              <SendCenter
                sample={sample}
                recipients={recipients}
                sendTarget={sendTarget}
                friendAddress={friendAddress}
                onTarget={setSendTarget}
                onFriend={setFriendAddress}
              />
            ) : null}
            {view === "lesson" && step === "sell" ? (
              <p className={styles.lesson}>
                Selling moves the price back down. A round trip usually returns less than you paid because each trade
                charges a fee.
              </p>
            ) : null}
            {view === "lesson" && step === "finish" ? (
              <FinishPanel
                sample={sample}
                coin={coin}
                history={history}
                quoteReserve={quoteReserve}
                graduationPct={graduationPct}
                quiz={quiz}
                onQuiz={(id, value) => setQuiz((current) => ({ ...current, [id]: value }))}
                onInspect={openInspect}
              />
            ) : null}

            {error ? (
              <p className={styles.error} role="alert">
                Error. {error}
              </p>
            ) : null}
            {waitNote ? <p className={styles.wait}>{waitNote}</p> : null}
            {txPhase !== "idle" ? (
              <p className={styles.statusStrip} aria-live="polite">
                {(["review", "approve", "confirming", "confirmed"] as TxPhase[]).map((phase) => (
                  <span key={phase}>
                    {phase === "review"
                      ? "Review"
                      : phase === "approve"
                        ? "Approve in Phantom"
                        : phase === "confirming"
                          ? "Confirming on Solana"
                          : "Confirmed"}
                    {txPhase === phase ? " · now" : ""}
                  </span>
                ))}
              </p>
            ) : null}
          </section>

          <section className={styles.activity} aria-label="Recent activity">
            <HistoryView items={history.slice(0, 4)} sample={sample} onInspect={openInspect} compact />
          </section>
        </div>

        <aside className={styles.ticket} aria-label="Action">
          {showPreview || step === "launch" ? (
            <PreviewTicket
              sample={sample}
              launched={launched}
              name={launched ? coin?.name ?? name : name}
              ticker={launched ? coin?.symbol ?? ticker : ticker}
              artworkId={launched ? coin?.artworkPreset ?? artworkId : artworkId}
              presetId={presetId}
              mint={coin?.mint}
              pool={coin?.pool}
              launchCost={launchCost}
            />
          ) : null}

          {step === "connect" ? (
            <>
              <h2>Connect</h2>
              <p className={styles.body}>
                Connecting only shares your public address. Nothing moves until you approve a transaction in Phantom.
              </p>
              {sample ? (
                <button type="button" className={styles.primary} onClick={() => setStep("fund")}>
                  Next: Get test SOL
                </button>
              ) : wallet ? (
                <button type="button" className={styles.primary} onClick={() => setStep("fund")}>
                  Next: Get test SOL
                </button>
              ) : (
                <p className={styles.caption}>
                  Connecting only shares your public address. Nothing moves until you approve a transaction in Phantom.
                </p>
              )}
            </>
          ) : null}

          {step === "fund" ? (
            <>
              <h2>Fund</h2>
              <p className={styles.body}>
                {canContinueFunded
                  ? "This wallet already has test SOL. You can continue. You can still claim if you have not claimed yet."
                  : "Claim 0.1 test SOL once for this wallet."}
              </p>
              {!sample && !sessionReady ? (
                <p className={styles.caption}>
                  Confirm this wallet first. Phantom will ask you to sign a message. This does not transfer funds.
                </p>
              ) : !treasuryEmpty ? (
                <button
                  type="button"
                  className={styles.primary}
                  onClick={() => void onFund()}
                  disabled={sample || (!sample && !sessionReady)}
                >
                  Get 0.1 test SOL
                </button>
              ) : (
                <p className={styles.wait}>The test SOL treasury is empty. Drydock cannot send a grant right now.</p>
              )}
              {canContinueFunded || sample ? (
                <button type="button" className={styles.secondary} onClick={() => setStep("launch")}>
                  Continue without claiming
                </button>
              ) : null}
            </>
          ) : null}

          {step === "launch" && !launched ? (
            <>
              <h2>Launch</h2>
              {!sample && !sessionReady ? (
                <p className={styles.caption}>
                  Confirm this wallet before the first launch. The signature does not transfer funds.
                </p>
              ) : (
                <button type="button" className={styles.primary} onClick={() => void onLaunch()}>
                  Launch with Phantom
                </button>
              )}
              <ConfigsNote />
            </>
          ) : null}

          {step === "launch" && launched ? (
            <button type="button" className={styles.primary} onClick={() => setStep("buy")}>
              Next: Buy
            </button>
          ) : null}

          {step === "buy" || (step === "sell" && freePlay === "buy") || (step === "finish" && freePlay === "buy") ? (
            <BuyTicket
              sample={sample}
              buySol={buySol}
              quote={quote}
              ticker={coin?.symbol ?? ticker}
              highAntiSniper={highAntiSniper}
              feeBps={feeBps}
              onAmount={setBuySol}
              tradingOpen={curveTradingOpen}
              lifecycle={lifecycle}
              onBuy={() => void onBuy()}
            />
          ) : null}

          {step === "send" ? (
            <>
              <h2>Send</h2>
              <p>Default: Send 25% to Alex.</p>
              <div className={styles.field}>
                <label htmlFor="send-amount">Tokens to send</label>
                <input
                  id="send-amount"
                  value={sendAmount}
                  placeholder={formatTokenAmount(defaultSend)}
                  onChange={(event) => setSendAmount(event.target.value)}
                />
              </div>
              <p className={styles.mono}>
                Amount: {sendAmount || formatTokenAmount(defaultSend)} {coin?.symbol ?? ticker}
              </p>
              <p>
                You, before: {formatTokenAmount(tokenAmount)} · You, after:{" "}
                {formatTokenAmount(
                  (
                    BigInt(tokenAmount || "0") -
                    BigInt((sendAmount ? parseTokenToBaseUnits(sendAmount) : defaultSend) || "0")
                  ).toString(),
                )}
              </p>
              <p>First send may create the recipient&apos;s token account. That deposit is extra.</p>
              <button type="button" className={styles.primary} onClick={() => void onSend()}>
                Send with Phantom
              </button>
            </>
          ) : null}

          {step === "sell" || (step === "finish" && freePlay === "sell") ? (
            <>
              <h2>Sell</h2>
              <p>Default: Sell 25%</p>
              <div className={styles.field}>
                <label htmlFor="sell-amount">Tokens to sell</label>
                <input
                  id="sell-amount"
                  value={sellAmount}
                  placeholder={formatTokenAmount(defaultSell)}
                  onChange={(event) => setSellAmount(event.target.value)}
                />
              </div>
              <p className={styles.mono}>
                Tokens to sell: {sellAmount || formatTokenAmount(defaultSell)} {coin?.symbol ?? ticker}
              </p>
              {quote ? (
                <div className={styles.summary}>
                  <div>
                    <span>Estimated SOL returned</span>
                    <span className={styles.mono}>{formatLamports(quote.amountOut)} SOL</span>
                  </div>
                  <div>
                    <span>Current trading fee</span>
                    <span>{feeBpsLabel(quote.feeBps)}</span>
                  </div>
                  <div>
                    <span>Minimum received</span>
                    <span className={styles.mono}>{formatLamports(quote.minimumAmountOut)} SOL</span>
                  </div>
                </div>
              ) : (
                <p className={styles.caption}>Estimate. The quote can change before you approve.</p>
              )}
              <p>
                Creator fees so far:{" "}
                <span className={styles.mono}>{formatLamportsExact(creatorFees, 9)} SOL</span>
              </p>
              <p className={styles.caption}>Small trades make tiny fees. Amounts show extra decimals.</p>
              {!curveTradingOpen ? (
                <p className={styles.wait}>
                  Curve trading is {lifecycle === "migrated" ? "migrated" : "complete"}. This pool no longer accepts buys
                  or sells on the bonding curve.
                </p>
              ) : (
                <button type="button" className={styles.primary} onClick={() => void onSell()}>
                  Sell with Phantom
                </button>
              )}
              <div className={styles.row}>
                <button type="button" className={styles.secondary} onClick={() => setFreePlay("buy")}>
                  Buy
                </button>
                <button type="button" className={styles.secondary} onClick={() => setFreePlay("sell")}>
                  Sell
                </button>
              </div>
              {completed.sell ? (
                <button type="button" className={styles.secondary} onClick={() => setStep("finish")}>
                  Next: Finish
                </button>
              ) : null}
            </>
          ) : null}

          {step === "finish" ? (
            <>
              <h2>Finish</h2>
              <p>
                Accrued creator fees:{" "}
                <span className={styles.mono}>{formatLamportsExact(creatorFees, 9)} SOL</span>
              </p>
              <p className={styles.caption}>Claim creator fees stays hidden until claiming is ready.</p>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  if (wallet) sessionStorage.removeItem(`drydock-learn-mint:${wallet}`);
                  setCoin(null);
                  setName("");
                  setTicker("");
                  setDescription("");
                  setTokenAmount("0");
                  setQuoteReserve("0");
                  setPrice(null);
                  setCreatorFees("0");
                  setPriceSnapshots([]);
                  setLiveCurve(PREVIEW_CURVE);
                  setCurveFromChain(false);
                  setLifecycle(null);
                  setLaunchCost(null);
                  setStep("launch");
                  setReceipt(null);
                }}
              >
                Launch another coin
              </button>
            </>
          ) : null}
        </aside>
      </div>

      {receipt ? (
        <div className={styles.receipts} ref={receiptRef} tabIndex={-1}>
          <Receipt
            receipt={receipt}
            sample={sample}
            onInspect={() => receipt.signature && openInspect(receipt.signature)}
            onNext={goNextFromReceipt}
            onRetry={() => setReceipt(null)}
          />
        </div>
      ) : (
        <div className={styles.receipts}>No receipts yet. The next confirmed action posts the first one.</div>
      )}

      <footer className={styles.footer}>
        Drydock is an independent practice launchpad built on Meteora. Not affiliated with Meteora.
      </footer>

      <InspectorDrawer
        open={Boolean(inspectSig)}
        signature={inspectSig}
        sample={sample}
        kind={inspectKind}
        labelContext={labelContext}
        onClose={() => {
          setInspectSig(null);
          setInspectKind(undefined);
        }}
      />
    </div>
  );
}

function ConnectPanel(props: {
  wallet: string | null;
  solLamports: string | null;
}) {
  return (
    <>
      <h1>Connect Phantom</h1>
      <p className={styles.body}>Install Phantom if it is missing. Switch Phantom to Solana Devnet. Then connect.</p>
      <p className={styles.stamp}>Sample</p>
      {props.wallet ? (
        <div>
          <p className={styles.ok}>Connected</p>
          <p>Your address</p>
          <p className={styles.mono}>{shortenAddress(props.wallet, 6)}</p>
          <p>
            Devnet SOL balance:{" "}
            <span className={styles.mono}>
              {props.solLamports == null ? "Reading chain…" : `${formatLamports(props.solLamports)} SOL`}
            </span>
          </p>
          <p>Public address. Safe to share.</p>
          <p>Connecting shared your public address. Nothing moved.</p>
        </div>
      ) : null}
      <p className={styles.lesson}>
        Connecting only shares your public address. Nothing moves until you approve a transaction in Phantom.
      </p>
      <p className={styles.caption}>Never share your recovery phrase. Drydock will never ask for your recovery phrase.</p>
    </>
  );
}

function FundPanel(props: {
  sample: boolean;
  wallet: string | null;
  solLamports: string | null;
  treasuryEmpty: boolean;
  canContinue: boolean;
  onCopy: () => void;
  onRefresh: () => void;
  onContinue: () => void;
}) {
  return (
    <>
      <h1>Get test SOL</h1>
      <p className={styles.body}>
        Drydock sends 0.1 test SOL to your wallet. You need SOL to create accounts and pay network fees.
      </p>
      <p className={styles.mono}>
        {props.sample ? "Sample · " : ""}
        Devnet SOL balance: {props.solLamports == null ? "—" : `${formatLamports(props.solLamports)} SOL`}
      </p>
      {props.treasuryEmpty ? (
        <div className={styles.wait}>
          <strong>Treasury is empty</strong>
          <p>
            Drydock cannot send test SOL right now. Copy your address. Request devnet SOL from a public faucet. Come
            back. We will check your balance.
          </p>
          <p>If this wallet already has test SOL, you can still launch.</p>
          <div className={styles.row}>
            <button type="button" className={styles.secondary} onClick={props.onCopy}>
              Copy address
            </button>
            <a className={styles.secondary} href="https://faucet.solana.com" target="_blank" rel="noreferrer">
              Open Solana Faucet
            </a>
            <button type="button" className={styles.secondary} onClick={props.onRefresh}>
              Check balance
            </button>
            {props.canContinue ? (
              <button type="button" className={styles.secondary} onClick={props.onContinue}>
                Continue if funded
              </button>
            ) : null}
          </div>
          <p>
            <a href="https://faucet.quicknode.com/solana/devnet" target="_blank" rel="noreferrer">
              QuickNode
            </a>
            {" · "}
            <a href="https://devnetfaucet.org" target="_blank" rel="noreferrer">
              Devnet Faucet
            </a>
          </p>
        </div>
      ) : null}
      <p className={styles.lesson}>
        This is real Solana devnet data. Devnet SOL is free and has no real-world value. You need SOL to create accounts
        and pay network fees.
      </p>
    </>
  );
}

function LaunchForm(props: {
  sample: boolean;
  name: string;
  ticker: string;
  description: string;
  artworkId: string;
  presetId: LearnPresetId;
  showFeeWhy: boolean;
  onName: (value: string) => void;
  onTicker: (value: string) => void;
  onDescription: (value: string) => void;
  onArtwork: (value: string) => void;
  onPreset: (value: LearnPresetId) => void;
  onToggleWhy: () => void;
}) {
  return (
    <>
      <h1>Design and launch a coin</h1>
      <p className={styles.body}>Name the coin. Pick artwork. Choose a fee preset. Launch with Phantom.</p>
      <div className={styles.field}>
        <label htmlFor="coin-name">Name. Required. 1–24 characters.</label>
        <input
          id="coin-name"
          value={props.name}
          onChange={(event) => props.onName(event.target.value)}
          disabled={props.sample}
        />
        <span className={styles.caption}>{utf8ByteLength(props.name)} / 24 bytes</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="coin-ticker">Ticker. Required. 2–8 letters or numbers.</label>
        <input
          id="coin-ticker"
          value={props.ticker}
          onChange={(event) => props.onTicker(event.target.value)}
          disabled={props.sample}
        />
      </div>
      <fieldset className={styles.field}>
        <legend>Artwork. Choose a preset. No upload.</legend>
        <div className={styles.artRow} role="radiogroup" aria-label="Artwork">
          {ARTWORK_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={styles.artBtn}
              role="radio"
              aria-checked={props.artworkId === preset.id}
              aria-label={preset.name}
              onClick={() => props.onArtwork(preset.id)}
              disabled={props.sample}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preset.src} alt="" />
            </button>
          ))}
        </div>
      </fieldset>
      <div className={styles.field}>
        <label htmlFor="coin-desc">Description. Optional. Up to 140 characters.</label>
        <textarea
          id="coin-desc"
          value={props.description}
          onChange={(event) => props.onDescription(event.target.value)}
          disabled={props.sample}
        />
      </div>
      <fieldset>
        <legend>Fee preset</legend>
        <div className={styles.presets} role="radiogroup" aria-label="Fee preset">
          <button
            type="button"
            className={styles.preset}
            role="radio"
            aria-checked={props.presetId === "simple"}
            onClick={() => props.onPreset("simple")}
            disabled={props.sample}
          >
            <strong>Simple — 1% fee</strong>
            <p>Every trade pays a fixed 1% base fee.</p>
          </button>
          <button
            type="button"
            className={styles.preset}
            role="radio"
            aria-checked={props.presetId === "anti-sniper"}
            onClick={() => props.onPreset("anti-sniper")}
            disabled={props.sample}
          >
            <strong>Anti-sniper — starts at 20%</strong>
            <p>Fee starts at 20%. It falls to 1% over 38 seconds.</p>
          </button>
        </div>
      </fieldset>
      <button type="button" className={styles.linkish} onClick={props.onToggleWhy}>
        Why do some launches start with high fees?
      </button>
      {props.showFeeWhy ? (
        <p>
          A high starting fee makes a fast first buy more expensive. The fee then falls. This coin uses the preset you
          choose. The other preset is for comparison only.
        </p>
      ) : null}
      <CurveChart
        points={PREVIEW_CURVE}
        label={props.sample ? "Sample" : "Preview"}
        caption="This chart is a preview. It is not live chain data."
      />
      <p className={styles.lesson}>
        A mint defines the token. Your launch created that definition and a Meteora pool holding the tokens. The creator
        still buys tokens from the pool.
      </p>
    </>
  );
}

function PreviewTicket(props: {
  sample: boolean;
  launched: boolean;
  name: string;
  ticker: string;
  artworkId: string;
  presetId: LearnPresetId;
  mint?: string;
  pool?: string;
  launchCost?: string | null;
}) {
  return (
    <div>
      <p className={styles.stamp}>{props.sample ? "Sample" : props.launched ? "Live" : "Preview"}</p>
      <CoinMark
        artworkId={props.artworkId}
        ticker={props.ticker}
        name={props.name || "Untitled coin"}
        size={160}
        state={props.sample ? "sample" : props.launched ? "live" : "preview"}
      />
      {!props.launched ? <p>This coin is not on Solana yet.</p> : null}
      {props.sample ? <p>Sample coin. Not launched.</p> : null}
      <div className={styles.summary}>
        <div>
          <span>Supply</span>
          <span className={styles.mono}>1,000,000,000</span>
        </div>
        <div>
          <span>Decimals</span>
          <span>6</span>
        </div>
        <div>
          <span>Priced in</span>
          <span>test SOL</span>
        </div>
        <div>
          <span>Graduates at</span>
          <span>0.2 SOL in the curve</span>
        </div>
        <div>
          <span>Fee</span>
          <span>{props.presetId === "simple" ? "Simple — 1% fee" : "Anti-sniper — starts at 20%"}</span>
        </div>
        <div>
          <span>Estimated launch cost</span>
          <span>{props.launchCost ? `${formatLamports(props.launchCost)} SOL` : "shown before signing"}</span>
        </div>
      </div>
      <p className={styles.caption}>Costs are estimated. Actual cost depends on devnet conditions.</p>
      {props.launched && props.mint ? (
        <p className={styles.mono}>
          Mint {shortenAddress(props.mint)} · Pool {props.pool ? shortenAddress(props.pool) : "—"}
        </p>
      ) : null}
    </div>
  );
}

function CoinDesk(props: {
  sample: boolean;
  coin: Coin;
  launched: boolean;
  curve: { x: number; y: number }[];
  price: string | null;
  quoteReserve: string;
  graduationPct: number;
  tokenAmount: string;
  solLamports: string | null;
  recipients: PracticeRecipient[];
  recipientTokens: Record<string, string>;
  preview: boolean;
  lifecycle: "trading" | "completed" | "migrated" | "missing" | null;
}) {
  return (
    <>
      <div className={styles.row}>
        <CoinMark
          artworkId={props.coin.artworkPreset}
          ticker={props.coin.symbol}
          name={props.coin.name}
          size={96}
          state={props.sample ? "sample" : "live"}
        />
        <div>
          <h1>{props.coin.name}</h1>
          <p className={styles.mono}>{props.coin.symbol}</p>
          {props.sample ? <p className={styles.stamp}>Sample</p> : null}
        </div>
      </div>
      <CurveChart
        points={props.curve}
        markerX={null}
        markerY={null}
        label={props.sample ? "Sample" : props.preview ? "Preview" : "Live"}
        caption={
          props.sample
            ? "This chart is a preview. It is not live chain data."
            : props.preview
              ? "This chart is a preview. Live price and progress come from chain after launch."
              : "Live price snapshots from chain. Prices are in test SOL."
        }
      />
      <p>
        Price:{" "}
        <span className={styles.mono}>
          {props.price ? `${props.price} SOL` : props.preview ? "Preview" : "Waiting on chain"}
        </span>
      </p>
      <div className={styles.progress}>
        <p>
          Progress toward 0.2 SOL in the curve:{" "}
          <span className={styles.mono}>
            {formatLamports(props.quoteReserve)} / 0.2 SOL
          </span>
        </p>
        <div className={styles.progressTrack} aria-hidden="true">
          <div className={styles.progressFill} style={{ width: `${props.graduationPct}%` }} />
        </div>
        <p className={styles.caption}>Curve trading stops at the threshold. This lesson does not require graduation.</p>
        {props.lifecycle && props.lifecycle !== "trading" ? (
          <p className={styles.wait}>Pool state: {props.lifecycle}.</p>
        ) : null}
      </div>
      <div className={styles.cards}>
        <div className={styles.card}>
          <strong>You</strong>
          <p className={styles.mono}>{props.solLamports == null ? "—" : `${formatLamports(props.solLamports)} SOL`}</p>
          <p className={styles.mono}>
            {formatTokenAmount(props.tokenAmount)} {props.coin.symbol}
          </p>
        </div>
        {props.recipients.map((recipient) => (
          <div className={styles.card} key={recipient.label}>
            <strong>{recipient.label}</strong>
            <p className={styles.caption}>Receive-only practice wallet</p>
            <p className={styles.mono}>
              {formatTokenAmount(props.recipientTokens[recipient.label] ?? "0")} {props.coin.symbol}
            </p>
          </div>
        ))}
      </div>
    </>
  );
}

function SendCenter(props: {
  sample: boolean;
  recipients: PracticeRecipient[];
  sendTarget: "Alex" | "Sam" | "friend";
  friendAddress: string;
  onTarget: (value: "Alex" | "Sam" | "friend") => void;
  onFriend: (value: string) => void;
}) {
  return (
    <>
      <h1>Send tokens</h1>
      <p className={styles.body}>Send 25% of your tokens to Alex. Or choose Sam. Or paste another public address.</p>
      <div className={styles.recipients} role="radiogroup" aria-label="Recipient">
        {props.recipients.map((recipient) => (
          <button
            key={recipient.label}
            type="button"
            className={styles.recipient}
            role="radio"
            aria-checked={props.sendTarget === recipient.label}
            onClick={() => props.onTarget(recipient.label)}
          >
            <strong>{recipient.label}</strong>
            <p>Receive-only practice wallet</p>
            <p className={styles.caption}>Tokens sent here stay here. They cannot be sent back.</p>
            <p className={styles.mono}>{shortenAddress(recipient.address, 6)}</p>
            {props.sample ? <p className={styles.stamp}>Sample</p> : null}
          </button>
        ))}
      </div>
      <button type="button" className={styles.secondary} onClick={() => props.onTarget("friend")}>
        Send to a friend
      </button>
      {props.sendTarget === "friend" ? (
        <GuardedInput
          label="Paste a public address. Never paste a recovery phrase."
          value={props.friendAddress}
          onChange={props.onFriend}
        />
      ) : null}
      <p className={styles.lesson}>
        Your wallet address and your token account are different. A token account records how many units of one token a
        wallet holds. The sender pays a small deposit to create the recipient&apos;s token account the first time.
      </p>
    </>
  );
}

function BuyTicket(props: {
  sample: boolean;
  buySol: string;
  quote: LiveQuote | null;
  ticker: string;
  highAntiSniper: boolean;
  feeBps: number | null;
  tradingOpen: boolean;
  lifecycle: "trading" | "completed" | "migrated" | "missing" | null;
  onAmount: (value: string) => void;
  onBuy: () => void;
}) {
  return (
    <>
      <h2>Buy</h2>
      {props.highAntiSniper ? (
        <div className={styles.wait}>
          <strong>Starting fee is still high</strong>
          <p>This launch starts at 20%. The fee falls to 1% over 38 seconds. You can wait. Then buy.</p>
          <p>
            Fee now: {props.feeBps != null ? feeBpsLabel(props.feeBps) : "20%"}
          </p>
        </div>
      ) : null}
      <div className={styles.field}>
        <label htmlFor="buy-amount">You pay, test SOL</label>
        <input id="buy-amount" value={props.buySol} onChange={(event) => props.onAmount(event.target.value)} />
      </div>
      <div className={styles.chips}>
        {["0.005", "0.01", "0.02"].map((amount) => (
          <button
            key={amount}
            type="button"
            className={styles.chip}
            aria-pressed={props.buySol === amount}
            onClick={() => props.onAmount(amount)}
          >
            {amount}
          </button>
        ))}
      </div>
      {props.quote ? (
        <div className={styles.summary}>
          <div>
            <span>Estimated tokens received</span>
            <span className={styles.mono}>
              {formatTokenAmount(props.quote.amountOut)} {props.ticker}
            </span>
          </div>
          <div>
            <span>Current trading fee</span>
            <span>{feeBpsLabel(props.quote.feeBps)}</span>
          </div>
          <div>
            <span>Minimum received</span>
            <span className={styles.mono}>
              {formatTokenAmount(props.quote.minimumAmountOut)} {props.ticker}
            </span>
          </div>
          <div>
            <span>Price impact</span>
            <span>{props.quote.priceImpactBps == null ? "—" : `${props.quote.priceImpactBps} bps`}</span>
          </div>
        </div>
      ) : (
        <p className={styles.caption}>Estimate. The quote can change before you approve.</p>
      )}
      <p className={styles.caption}>Account-creation cost is shown when a token account will be created.</p>
      {!props.tradingOpen ? (
        <p className={styles.wait}>
          Curve trading is {props.lifecycle === "migrated" ? "migrated" : "complete"}. This pool no longer accepts buys
          or sells on the bonding curve.
        </p>
      ) : (
        <button type="button" className={styles.primary} onClick={props.onBuy}>
          Buy with Phantom
        </button>
      )}
    </>
  );
}

function FinishPanel(props: {
  sample: boolean;
  coin: Coin | null;
  history: HistoryItem[];
  quoteReserve: string;
  graduationPct: number;
  quiz: Record<string, string>;
  onQuiz: (id: string, value: string) => void;
  onInspect: (signature: string) => void;
}) {
  return (
    <>
      <h1>Lesson complete</h1>
      <p className={styles.body}>Your coin is on Solana Devnet. Every step below is a real transaction. Test money only.</p>
      {props.sample ? <p className={styles.stamp}>Sample</p> : null}
      {props.coin ? (
        <CoinMark
          artworkId={props.coin.artworkPreset}
          ticker={props.coin.symbol}
          name={props.coin.name}
          size={96}
          state={props.sample ? "sample" : "live"}
        />
      ) : null}
      <p>
        Live progress. Graduation is optional. {formatLamports(props.quoteReserve)} / 0.2 SOL (
        {props.graduationPct.toFixed(0)}%)
      </p>
      <h2>Your transactions</h2>
      <HistoryView items={props.history} sample={props.sample} onInspect={props.onInspect} />
      <div className={styles.quiz}>
        {QUIZ.map((question) => (
          <fieldset key={question.id}>
            <legend>{question.prompt}</legend>
            {question.choices.map((choice) => (
              <label key={choice}>
                <input
                  type="radio"
                  name={question.id}
                  checked={props.quiz[question.id] === choice}
                  onChange={() => props.onQuiz(question.id, choice)}
                />
                {choice}
              </label>
            ))}
            {props.quiz[question.id] ? (
              <p className={props.quiz[question.id] === question.answer ? styles.ok : undefined}>
                {props.quiz[question.id] === question.answer ? "Correct. " : "Answer: "}
                {question.answer}
              </p>
            ) : null}
          </fieldset>
        ))}
      </div>
    </>
  );
}

function HistoryView(props: {
  items: HistoryItem[];
  sample: boolean;
  onInspect: (signature: string) => void;
  compact?: boolean;
}) {
  if (!props.items.length) {
    return <p>No transactions yet.</p>;
  }
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th>Time</th>
          <th>Action</th>
          <th>Status</th>
          <th>Signature</th>
        </tr>
      </thead>
      <tbody>
        {props.items.map((item) => (
          <tr key={item.id}>
            <td className={styles.mono}>{item.createdAt}</td>
            <td>
              {props.sample ? "Sample · " : ""}
              {item.kind}
            </td>
            <td>{item.status}</td>
            <td>
              <button type="button" onClick={() => props.onInspect(item.signature)}>
                {shortenAddress(item.signature, 4)}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CoinsView(props: { coins: Coin[]; sample: boolean; onOpen: (coin: Coin) => void }) {
  return (
    <>
      <h1>My coins</h1>
      {props.coins.length === 0 ? <p>No coins yet.</p> : null}
      {props.coins.map((item) => (
        <button key={item.id} type="button" className={styles.secondary} onClick={() => props.onOpen(item)}>
          {props.sample ? "Sample · " : ""}
          {item.name} ({item.symbol})
        </button>
      ))}
    </>
  );
}

function mergeHistory(
  current: HistoryItem[],
  incoming: { signature: string; kind: string; status: string; createdAt: string }[],
  wallet: string | null,
): HistoryItem[] {
  const seen = new Set(current.map((item) => item.signature));
  const extra: HistoryItem[] = [];
  for (const item of incoming) {
    if (seen.has(item.signature)) continue;
    extra.push({
      id: item.signature,
      wallet: wallet ?? "",
      kind: (item.kind as HistoryItem["kind"]) ?? "buy",
      coinId: null,
      mint: null,
      signature: item.signature,
      status: item.status === "failed" || item.status === "pending" || item.status === "expired" ? item.status : "confirmed",
      createdAt: item.createdAt,
    });
  }
  return extra.length ? [...extra, ...current] : current;
}

function ConfigsNote() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    void getConfigs().then((result) => {
      if (result.ok && !result.data.ready) {
        setNote(result.data.message || "Shared launch configs are not ready yet.");
      } else if (!result.ok) {
        setNote(result.unavailable ? "Shared launch configs are unavailable." : result.error);
      }
    });
  }, []);
  return note ? <p className={styles.wait}>{note}</p> : null;
}
