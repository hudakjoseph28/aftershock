"use client";

import { useState } from "react";
import type { WalletSession } from "@/lib/contract";
import { ensureWalletSession } from "@/lib/wallet/client";
import { WalletClientError } from "@/lib/wallet/errors";

type ConfirmWalletProps = {
  onConfirmed?: (session: WalletSession) => void;
};

export function ConfirmWallet({ onConfirmed }: ConfirmWalletProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  async function handleSign() {
    setBusy(true);
    setError(null);
    try {
      const session = await ensureWalletSession();
      setConfirmed(true);
      onConfirmed?.(session);
    } catch (caught) {
      setError(
        caught instanceof WalletClientError
          ? caught.message
          : "Could not confirm this wallet.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[20px] border border-[#E4DFD2] bg-[#FFFDF7] p-5 text-[#14213D]">
      <h2 className="text-2xl font-semibold">Confirm this wallet</h2>
      <p className="mt-2 text-sm leading-6">
        Phantom will ask you to sign a message. This does not transfer funds. It proves you control
        this address.
      </p>
      <p className="mt-2 text-sm">No SOL moves. No tokens move.</p>
      {confirmed ? (
        <p className="mt-4 text-sm text-[#187A55]">You signed a message. No funds moved.</p>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSign()}
          className="mt-4 inline-flex h-10 items-center rounded-full bg-[#3157E8] px-4 text-sm font-medium text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3157E8]"
        >
          Sign in Phantom
        </button>
      )}
      {error ? (
        <p role="alert" className="mt-3 text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
