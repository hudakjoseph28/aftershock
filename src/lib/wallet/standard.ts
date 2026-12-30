"use client";

import { SOLANA_DEVNET_CHAIN } from "@/lib/wallet/constants";

export type StandardWalletAccount = {
  address: string;
  publicKey: Uint8Array;
  chains: readonly string[];
  features: readonly string[];
  label?: string;
};

export type StandardWallet = {
  name: string;
  chains: readonly string[];
  accounts: readonly StandardWalletAccount[];
  features: Record<string, unknown>;
};

type WalletsApi = {
  get(): readonly StandardWallet[];
  on(event: "register" | "unregister", listener: (...wallets: StandardWallet[]) => void): () => void;
  register(...wallets: StandardWallet[]): () => void;
};

type ConnectFeature = {
  connect: (input?: { silent?: boolean }) => Promise<{
    accounts: readonly StandardWalletAccount[];
  }>;
};

type DisconnectFeature = {
  disconnect: () => Promise<void>;
};

type EventsFeature = {
  on: (
    event: "change",
    listener: (properties: {
      accounts?: readonly StandardWalletAccount[];
      chains?: readonly string[];
    }) => void,
  ) => () => void;
};

type SignMessageFeature = {
  signMessage: (input: {
    account: StandardWalletAccount;
    message: Uint8Array;
  }) => Promise<readonly { signature: Uint8Array; signedMessage?: Uint8Array }[]>;
};

type SignTransactionFeature = {
  supportedTransactionVersions?: readonly (number | "legacy")[];
  signTransaction: (input: {
    account: StandardWalletAccount;
    chain: typeof SOLANA_DEVNET_CHAIN;
    transaction: Uint8Array;
  }) => Promise<readonly { signedTransaction: Uint8Array }[]>;
};

type PhantomWindow = Window & {
  phantom?: {
    solana?: {
      isPhantom?: boolean;
    };
  };
};

let walletsApi: WalletsApi | undefined;
const registered = new Set<StandardWallet>();
const listeners: {
  register: Array<(...wallets: StandardWallet[]) => void>;
  unregister: Array<(...wallets: StandardWallet[]) => void>;
} = { register: [], unregister: [] };

function emit(event: "register" | "unregister", wallets: StandardWallet[]): void {
  for (const listener of listeners[event]) {
    try {
      listener(...wallets);
    } catch {
      // Wallet listeners must not break discovery.
    }
  }
}

function registerWallets(...wallets: StandardWallet[]): () => void {
  const fresh = wallets.filter((wallet) => !registered.has(wallet));
  if (fresh.length === 0) {
    return () => undefined;
  }
  for (const wallet of fresh) {
    registered.add(wallet);
  }
  emit("register", fresh);
  return () => {
    for (const wallet of fresh) {
      registered.delete(wallet);
    }
    emit("unregister", fresh);
  };
}

class AppReadyEvent extends Event {
  readonly detail: { register: WalletsApi["register"] };

  constructor(api: { register: WalletsApi["register"] }) {
    super("wallet-standard:app-ready");
    this.detail = api;
  }
}

export function getWallets(): WalletsApi {
  if (walletsApi) {
    return walletsApi;
  }
  walletsApi = {
    get: () => [...registered],
    on: (event, listener) => {
      listeners[event].push(listener);
      return () => {
        listeners[event] = listeners[event].filter((item) => item !== listener);
      };
    },
    register: registerWallets,
  };
  if (typeof window === "undefined") {
    return walletsApi;
  }
  const api = { register: registerWallets };
  window.addEventListener("wallet-standard:register-wallet", ((event: Event) => {
    const detail = (event as CustomEvent<(walletApi: { register: WalletsApi["register"] }) => void>).detail;
    detail(api);
  }) as EventListener);
  window.dispatchEvent(new AppReadyEvent(api));
  return walletsApi;
}

export function findPhantomWallet(): StandardWallet | null {
  const wallets = getWallets().get();
  return (
    wallets.find((wallet) => wallet.name === "Phantom") ??
    wallets.find(
      (wallet) =>
        wallet.chains.some((chain) => chain.startsWith("solana:")) &&
        "standard:connect" in wallet.features,
    ) ??
    null
  );
}

export function isPhantomInjected(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return Boolean((window as PhantomWindow).phantom?.solana?.isPhantom) || findPhantomWallet() !== null;
}

export async function waitForPhantom(timeoutMs = 2500): Promise<StandardWallet | null> {
  const existing = findPhantomWallet();
  if (existing) {
    return existing;
  }
  if (typeof window === "undefined") {
    return null;
  }
  getWallets();
  return await new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      off();
      resolve(findPhantomWallet());
    }, timeoutMs);
    const off = getWallets().on("register", () => {
      const wallet = findPhantomWallet();
      if (wallet) {
        window.clearTimeout(timer);
        off();
        resolve(wallet);
      }
    });
  });
}

export function pickDevnetAccount(
  accounts: readonly StandardWalletAccount[],
): StandardWalletAccount | null {
  return (
    accounts.find((account) => account.chains.includes(SOLANA_DEVNET_CHAIN)) ??
    accounts.find((account) => account.chains.some((chain) => chain.startsWith("solana:"))) ??
    null
  );
}

export function getConnectFeature(wallet: StandardWallet): ConnectFeature | null {
  const feature = wallet.features["standard:connect"];
  return isConnectFeature(feature) ? feature : null;
}

export function getDisconnectFeature(wallet: StandardWallet): DisconnectFeature | null {
  const feature = wallet.features["standard:disconnect"];
  return isDisconnectFeature(feature) ? feature : null;
}

export function getEventsFeature(wallet: StandardWallet): EventsFeature | null {
  const feature = wallet.features["standard:events"];
  return isEventsFeature(feature) ? feature : null;
}

export function getSignMessageFeature(wallet: StandardWallet): SignMessageFeature | null {
  const feature = wallet.features["solana:signMessage"];
  return isSignMessageFeature(feature) ? feature : null;
}

export function getSignTransactionFeature(
  wallet: StandardWallet,
): SignTransactionFeature | null {
  const feature = wallet.features["solana:signTransaction"];
  return isSignTransactionFeature(feature) ? feature : null;
}

function isConnectFeature(value: unknown): value is ConnectFeature {
  return Boolean(value && typeof value === "object" && "connect" in value);
}

function isDisconnectFeature(value: unknown): value is DisconnectFeature {
  return Boolean(value && typeof value === "object" && "disconnect" in value);
}

function isEventsFeature(value: unknown): value is EventsFeature {
  return Boolean(value && typeof value === "object" && "on" in value);
}

function isSignMessageFeature(value: unknown): value is SignMessageFeature {
  return Boolean(value && typeof value === "object" && "signMessage" in value);
}

function isSignTransactionFeature(value: unknown): value is SignTransactionFeature {
  return Boolean(value && typeof value === "object" && "signTransaction" in value);
}
