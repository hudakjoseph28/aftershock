"use client";

import type { WalletSession } from "@/lib/contract";
import { bytesToBase64, utf8Bytes } from "@/lib/wallet/bytes";
import { SOLANA_DEVNET_CHAIN } from "@/lib/wallet/constants";
import {
  WalletClientError,
  cancelMessage,
  isUserCancel,
} from "@/lib/wallet/errors";
import { looksLikeSecretPaste } from "@/lib/wallet/phrase";
import {
  findPhantomWallet,
  getConnectFeature,
  getDisconnectFeature,
  getEventsFeature,
  getSignMessageFeature,
  getSignTransactionFeature,
  isPhantomInjected,
  pickDevnetAccount,
  waitForPhantom,
  type StandardWallet,
  type StandardWalletAccount,
} from "@/lib/wallet/standard";

export type ConnectedWallet = {
  address: string;
  publicKey: Uint8Array;
};

export type WalletChange = ConnectedWallet | null;

type Listener = (account: WalletChange) => void;

type PhantomProvider = {
  isPhantom?: boolean;
  publicKey?: { toBytes(): Uint8Array; toBase58(): string } | null;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBytes(): Uint8Array; toBase58(): string };
  }>;
  disconnect: () => Promise<void>;
  signMessage: (
    message: Uint8Array,
    display?: string,
  ) => Promise<{ signature: Uint8Array }>;
  signTransaction: <T>(transaction: T) => Promise<T>;
  on: (event: "accountChanged" | "disconnect", handler: (...args: unknown[]) => void) => void;
  off?: (event: "accountChanged" | "disconnect", handler: (...args: unknown[]) => void) => void;
};

const listeners = new Set<Listener>();
let currentAccount: ConnectedWallet | null = null;
let currentWallet: StandardWallet | null = null;
let currentStandardAccount: StandardWalletAccount | null = null;
let stopEvents: (() => void) | null = null;
let started = false;

export function getConnectedWallet(): ConnectedWallet | null {
  return currentAccount;
}

export function subscribeWallet(listener: Listener): () => void {
  startWalletBridge();
  listeners.add(listener);
  listener(currentAccount);
  return () => {
    listeners.delete(listener);
  };
}

export async function detectPhantom(): Promise<boolean> {
  startWalletBridge();
  const wallet = await waitForPhantom();
  return wallet !== null || isPhantomInjected();
}

export async function connectPhantom(): Promise<ConnectedWallet> {
  startWalletBridge();
  try {
    const wallet = (await waitForPhantom()) ?? findPhantomWallet();
    if (wallet) {
      const connect = getConnectFeature(wallet);
      if (!connect) {
        throw new WalletClientError("missing", "Phantom is not installed in this browser.");
      }
      const { accounts } = await connect.connect();
      const account = pickDevnetAccount(accounts.length > 0 ? accounts : wallet.accounts);
      if (!account) {
        throw new WalletClientError(
          "account",
          "Connect a Phantom account that can use Solana Devnet.",
        );
      }
      setConnected(wallet, account);
      return currentAccount as ConnectedWallet;
    }
    const provider = injectedProvider();
    if (!provider) {
      throw new WalletClientError("missing", "Phantom is not installed in this browser.");
    }
    const connected = await provider.connect();
    const account = {
      address: connected.publicKey.toBase58(),
      publicKey: connected.publicKey.toBytes(),
    };
    currentWallet = null;
    currentStandardAccount = null;
    currentAccount = account;
    emit(account);
    return account;
  } catch (error) {
    throw wrapWalletError(error);
  }
}

export async function disconnectPhantom(): Promise<void> {
  startWalletBridge();
  try {
    if (currentWallet) {
      const disconnect = getDisconnectFeature(currentWallet);
      if (disconnect) {
        await disconnect.disconnect();
      }
    } else {
      await injectedProvider()?.disconnect();
    }
  } catch (error) {
    if (!isUserCancel(error)) {
      throw wrapWalletError(error);
    }
  } finally {
    await logoutSession();
    clearConnected();
  }
}

export async function signAuthMessage(message: string): Promise<Uint8Array> {
  if (looksLikeSecretPaste(message)) {
    throw new WalletClientError("secret", "Never enter a recovery phrase or private key here.");
  }
  const account = requireAccount();
  try {
    if (currentWallet && currentStandardAccount) {
      const feature = getSignMessageFeature(currentWallet);
      if (!feature) {
        throw new WalletClientError("sign", "This wallet cannot sign a message.");
      }
      const [result] = await feature.signMessage({
        account: currentStandardAccount,
        message: utf8Bytes(message),
      });
      if (!result?.signature) {
        throw new WalletClientError("sign", "Phantom did not return a signature.");
      }
      return result.signature;
    }
    const provider = injectedProvider();
    if (!provider) {
      throw new WalletClientError("missing", "Phantom is not installed in this browser.");
    }
    const signed = await provider.signMessage(utf8Bytes(message), "utf8");
    void account;
    return signed.signature;
  } catch (error) {
    throw wrapWalletError(error);
  }
}

export async function signDevnetTransaction(transaction: Uint8Array): Promise<Uint8Array> {
  requireAccount();
  try {
    if (currentWallet && currentStandardAccount) {
      if (!currentStandardAccount.chains.includes(SOLANA_DEVNET_CHAIN)) {
        throw new WalletClientError(
          "chain",
          "Phantom may be on the wrong network. Switch to Solana Devnet. Your form is saved.",
        );
      }
      const feature = getSignTransactionFeature(currentWallet);
      if (!feature || !currentStandardAccount.features.includes("solana:signTransaction")) {
        throw new WalletClientError("sign", "This wallet cannot sign a Solana transaction.");
      }
      const [result] = await feature.signTransaction({
        account: currentStandardAccount,
        chain: SOLANA_DEVNET_CHAIN,
        transaction,
      });
      if (!result?.signedTransaction) {
        throw new WalletClientError("sign", "Phantom did not return a signed transaction.");
      }
      return result.signedTransaction;
    }
    throw new WalletClientError(
      "sign",
      "Connect Phantom through Wallet Standard to sign on Solana Devnet.",
    );
  } catch (error) {
    throw wrapWalletError(error);
  }
}

export async function fetchSession(): Promise<WalletSession | null> {
  const response = await fetch("/api/auth/session", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw new WalletClientError("session", "Could not read the wallet session.");
  }
  return (await response.json()) as WalletSession;
}

export async function logoutSession(): Promise<void> {
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: "{}",
  }).catch(() => undefined);
}

export async function ensureWalletSession(): Promise<WalletSession> {
  const account = requireAccount();
  const existing = await fetchSession();
  if (existing && existing.wallet === account.address) {
    return existing;
  }
  if (existing && existing.wallet !== account.address) {
    await logoutSession();
  }
  const challenge = await requestChallenge(account.address);
  const signature = await signAuthMessage(challenge.message);
  return verifyChallenge({
    wallet: account.address,
    nonce: challenge.nonce,
    signature,
  });
}

export async function requestChallenge(wallet: string): Promise<{
  nonce: string;
  wallet: string;
  message: string;
  expiresAt: string;
}> {
  if (looksLikeSecretPaste(wallet)) {
    throw new WalletClientError("secret", "Never enter a recovery phrase or private key here.");
  }
  const response = await fetch("/api/auth/challenge", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet }),
  });
  const body = (await response.json()) as { error?: string } & {
    nonce: string;
    wallet: string;
    message: string;
    expiresAt: string;
  };
  if (!response.ok) {
    throw new WalletClientError("challenge", body.error ?? "Could not start wallet confirmation.");
  }
  return body;
}

export async function verifyChallenge(input: {
  wallet: string;
  nonce: string;
  signature: Uint8Array;
}): Promise<WalletSession> {
  const response = await fetch("/api/auth/verify", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      wallet: input.wallet,
      nonce: input.nonce,
      signature: bytesToBase64(input.signature),
    }),
  });
  const body = (await response.json()) as WalletSession & { error?: string };
  if (!response.ok) {
    throw new WalletClientError("verify", body.error ?? "Wallet confirmation failed.");
  }
  return body;
}

export async function fetchDevnetBalance(wallet: string): Promise<string> {
  if (looksLikeSecretPaste(wallet)) {
    throw new WalletClientError("secret", "Never enter a recovery phrase or private key here.");
  }
  const response = await fetch(`/api/auth/balance?wallet=${encodeURIComponent(wallet)}`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  const body = (await response.json()) as { lamports?: string; error?: string };
  if (!response.ok || !body.lamports) {
    throw new WalletClientError("balance", body.error ?? "Could not read the devnet SOL balance.");
  }
  return body.lamports;
}

export function shortenAddress(address: string): string {
  if (address.length <= 10) {
    return address;
  }
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

function startWalletBridge(): void {
  if (started || typeof window === "undefined") {
    return;
  }
  started = true;
  void waitForPhantom().then((wallet) => {
    if (wallet) {
      bindWalletEvents(wallet);
    }
  });
}

function bindWalletEvents(wallet: StandardWallet): void {
  stopEvents?.();
  const events = getEventsFeature(wallet);
  if (!events) {
    return;
  }
  stopEvents = events.on("change", (properties) => {
    void handleAccountChange(wallet, properties.accounts ?? wallet.accounts);
  });
}

async function handleAccountChange(
  wallet: StandardWallet,
  accounts: readonly StandardWalletAccount[],
): Promise<void> {
  const next = pickDevnetAccount(accounts);
  if (!next) {
    await logoutSession();
    clearConnected();
    return;
  }
  if (currentAccount && currentAccount.address !== next.address) {
    await logoutSession();
  }
  setConnected(wallet, next);
}

function setConnected(wallet: StandardWallet, account: StandardWalletAccount): void {
  currentWallet = wallet;
  currentStandardAccount = account;
  currentAccount = {
    address: account.address,
    publicKey: account.publicKey,
  };
  bindWalletEvents(wallet);
  emit(currentAccount);
}

function clearConnected(): void {
  currentWallet = null;
  currentStandardAccount = null;
  currentAccount = null;
  emit(null);
}

function emit(account: WalletChange): void {
  for (const listener of listeners) {
    listener(account);
  }
}

function requireAccount(): ConnectedWallet {
  if (!currentAccount) {
    throw new WalletClientError("connect", "Connect Phantom first.");
  }
  return currentAccount;
}

function injectedProvider(): PhantomProvider | null {
  if (typeof window === "undefined") {
    return null;
  }
  const provider = (window as Window & { phantom?: { solana?: PhantomProvider } }).phantom
    ?.solana;
  return provider?.isPhantom ? provider : null;
}

function wrapWalletError(error: unknown): WalletClientError {
  if (error instanceof WalletClientError) {
    return error;
  }
  if (isUserCancel(error)) {
    return new WalletClientError("cancel", cancelMessage());
  }
  const message = error instanceof Error ? error.message : "Phantom request failed.";
  return new WalletClientError("wallet", message);
}
