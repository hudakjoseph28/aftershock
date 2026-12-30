"use client";

import { useState } from "react";
import { TEST_COPY } from "@/components/test/copy";
import { explorerAddress, shortAddress } from "@/components/test/format";

function AddressRow({
  label,
  helper,
  value,
  empty,
  copyLabel,
  openLabel,
}: {
  label: string;
  helper: string;
  value: string | null;
  empty: string;
  copyLabel: string;
  openLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  async function copy() {
    if (!value) return;
    await navigator.clipboard.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className="border-t border-line py-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-medium text-ink">{label}</div>
          <p className="mt-1 text-xs text-ink-muted">{helper}</p>
        </div>
        {value ? (
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            className="font-mono text-xs text-cobalt"
          >
            {expanded ? value : shortAddress(value, 6)}
          </button>
        ) : (
          <span className="text-xs text-ink-faint">{empty}</span>
        )}
      </div>
      {value && (
        <div className="mt-2 flex flex-wrap gap-3 text-xs">
          <button type="button" onClick={copy} className="text-cobalt">
            {copied ? TEST_COPY.copied : copyLabel}
          </button>
          <a href={explorerAddress(value)} target="_blank" rel="noreferrer" className="text-cobalt">
            {openLabel}
          </a>
        </div>
      )}
    </div>
  );
}

export function AddressPanel({
  config,
  mint,
  pool,
  live,
}: {
  config: string | null;
  mint: string | null;
  pool: string | null;
  live: boolean;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium text-ink">{TEST_COPY.addressTitle}</h2>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            live ? "bg-green-wash text-green" : "bg-vermilion/10 text-vermilion"
          }`}
        >
          {live ? TEST_COPY.live : TEST_COPY.preview}
        </span>
      </div>
      <p className="mt-1 text-sm text-ink-muted">{TEST_COPY.addressHelper}</p>
      <p className="mt-2 text-xs text-ink-muted">
        {live ? TEST_COPY.afterLaunchAccounts : TEST_COPY.beforeLaunchAccounts}
      </p>
      <AddressRow
        label={TEST_COPY.configLabel}
        helper={TEST_COPY.configHelper}
        value={config}
        empty={config ? TEST_COPY.configPending : TEST_COPY.configEmpty}
        copyLabel={TEST_COPY.copyConfig}
        openLabel={TEST_COPY.openConfig}
      />
      <AddressRow
        label={TEST_COPY.mintLabel}
        helper={TEST_COPY.mintHelper}
        value={mint}
        empty="Mint address appears after the launch confirms."
        copyLabel={TEST_COPY.copyMint}
        openLabel={TEST_COPY.openMint}
      />
      <AddressRow
        label={TEST_COPY.poolLabel}
        helper={TEST_COPY.poolHelper}
        value={pool}
        empty={TEST_COPY.poolEmpty}
        copyLabel={TEST_COPY.copyPool}
        openLabel={TEST_COPY.openPool}
      />
      <p className="mt-2 text-xs text-ink-faint">{TEST_COPY.explorerNote}</p>
    </section>
  );
}
