"use client";

import { useEffect, useState } from "react";
import { PHANTOM_INSTALL_URL } from "@/lib/wallet/constants";
import {
  connectPhantom,
  detectPhantom,
  disconnectPhantom,
  fetchDevnetBalance,
  shortenAddress,
  subscribeWallet,
  type ConnectedWallet,
} from "@/lib/wallet/client";
import { WalletClientError } from "@/lib/wallet/errors";

type ConnectPhantomProps = {
  onConnected?: (wallet: ConnectedWallet) => void;
  onDisconnected?: () => void;
};

export function ConnectPhantom({ onConnected, onDisconnected }: ConnectPhantomProps) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [switched, setSwitched] = useState(false);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [balance, setBalance] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void detectPhantom().then((found) => {
      if (!cancelled) {
        setInstalled(found);
      }
    });
    const unsubscribe = subscribeWallet((account) => {
      setWallet(account);
      if (!account) {
        setBalance(null);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!wallet) {
      return;
    }
    let cancelled = false;
    void fetchDevnetBalance(wallet.address)
      .then((lamports) => {
        if (!cancelled) {
          setBalance(formatSol(lamports));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBalance(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [wallet]);

  async function handleCheckAgain() {
    setError(null);
    setInstalled(await detectPhantom());
  }

  async function handleConnect() {
    setBusy(true);
    setError(null);
    try {
      const connected = await connectPhantom();
      setWallet(connected);
      onConnected?.(connected);
    } catch (caught) {
      setError(caught instanceof WalletClientError ? caught.message : "Could not connect Phantom.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setError(null);
    try {
      await disconnectPhantom();
      setWallet(null);
      onDisconnected?.();
    } catch (caught) {
      setError(caught instanceof WalletClientError ? caught.message : "Could not disconnect.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy() {
    if (!wallet) {
      return;
    }
    await navigator.clipboard.writeText(wallet.address);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section className="rounded-[20px] border border-[#E4DFD2] bg-[#FFFDF7] p-5 text-[#14213D]">
      <p className="text-xs font-medium uppercase tracking-wide text-[#3157E8]">
        Solana Devnet · Test money
      </p>
      <h2 className="mt-2 text-2xl font-semibold">Connect Phantom</h2>
      <p className="mt-2 text-sm leading-6">
        Install Phantom if it is missing. Switch Phantom to Solana Devnet. Then connect.
      </p>
      <p className="mt-2 text-sm leading-6">
        Connecting only shares your public address. Nothing moves until you approve a transaction in
        Phantom.
      </p>

      <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-6">
        <li>Install Phantom from phantom.com if it is missing.</li>
        <li>
          In Phantom, open the profile avatar. Go to Settings → Developer Settings → Testnet Mode.
          Choose Solana Devnet.
        </li>
        <li>Confirm you switched. Then connect.</li>
      </ol>

      {installed === false ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm">Phantom is not installed in this browser.</p>
          <p className="text-sm">Install Phantom from phantom.com. Then check again.</p>
          <div className="flex flex-wrap gap-2">
            <a
              href={PHANTOM_INSTALL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center rounded-full bg-[#3157E8] px-4 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3157E8]"
            >
              Install Phantom
            </a>
            <button
              type="button"
              onClick={() => void handleCheckAgain()}
              className="inline-flex h-10 items-center rounded-full border border-[#14213D] px-4 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3157E8]"
            >
              Check again
            </button>
          </div>
        </div>
      ) : null}

      {installed !== false && !wallet ? (
        <div className="mt-4 space-y-3">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={switched}
              onChange={(event) => setSwitched(event.target.checked)}
              className="mt-1"
            />
            <span>I switched Phantom to Solana Devnet.</span>
          </label>
          <button
            type="button"
            disabled={!switched || busy || installed === null}
            onClick={() => void handleConnect()}
            className="inline-flex h-10 items-center rounded-full bg-[#3157E8] px-4 text-sm font-medium text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3157E8]"
          >
            Connect Phantom
          </button>
        </div>
      ) : null}

      {wallet ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm font-medium text-[#187A55]">Connected</p>
          <p className="text-sm">Your address</p>
          <p className="font-mono text-sm">{expanded ? wallet.address : shortenAddress(wallet.address)}</p>
          <p className="text-sm">Public address. Safe to share.</p>
          <p className="text-sm">Connecting shared your public address. Nothing moved.</p>
          <p className="text-sm">
            Devnet SOL balance: {balance === null ? "Checking…" : `${balance} SOL`}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex h-10 items-center rounded-full border border-[#14213D] px-4 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3157E8]"
            >
              {copied ? "Copied" : "Copy address"}
            </button>
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="inline-flex h-10 items-center rounded-full border border-[#14213D] px-4 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3157E8]"
            >
              {expanded ? "Hide full address" : "Show full address"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisconnect()}
              className="inline-flex h-10 items-center rounded-full border border-[#14213D] px-4 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3157E8]"
            >
              Disconnect
            </button>
          </div>
        </div>
      ) : null}

      <p className="mt-4 text-sm">Never share your recovery phrase.</p>
      <p className="text-sm">Drydock will never ask for your recovery phrase.</p>
      {error ? (
        <p role="alert" className="mt-3 text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function formatSol(lamports: string): string {
  const value = BigInt(lamports);
  const sol = BigInt(1_000_000_000);
  const whole = value / sol;
  const fraction = (value % sol).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction === "" ? whole.toString() : `${whole.toString()}.${fraction}`;
}
