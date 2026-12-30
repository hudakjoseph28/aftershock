"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { TransactionKind } from "@/lib/contract";
import { DevnetBadge } from "@/components/shell/devnet-badge";
import { shorten } from "@/lib/inspect/bytes";
import type { InspectorPayload, LabelContext } from "@/lib/inspect/types";
import styles from "./inspector.module.css";

export type InspectorDrawerProps = {
  signature: string | null;
  onClose: () => void;
  open?: boolean;
  sample?: boolean;
  kind?: TransactionKind;
  labelContext?: LabelContext;
};

function statusLabel(status: InspectorPayload["status"]): string {
  switch (status) {
    case "confirming":
      return "Confirming";
    case "confirmed":
      return "Confirmed";
    case "failed":
      return "Failed";
    case "indexing":
      return "Still indexing";
    case "expired":
      return "Expired";
  }
}

function formatTime(blockTime: number | null): string {
  if (!blockTime) return "Time pending";
  return new Date(blockTime * 1000).toLocaleString();
}

function inspectUrl(signature: string, kind: TransactionKind | undefined, labels: LabelContext | undefined): string {
  const url = new URL(`/api/history/${signature}`, window.location.origin);
  if (kind) url.searchParams.set("kind", kind);
  if (labels?.you) url.searchParams.set("wallet", labels.you);
  if (labels?.alex) url.searchParams.set("alex", labels.alex);
  if (labels?.sam) url.searchParams.set("sam", labels.sam);
  if (labels?.classmate) url.searchParams.set("classmate", labels.classmate);
  if (labels?.mint) url.searchParams.set("mint", labels.mint);
  if (labels?.ticker) url.searchParams.set("ticker", labels.ticker);
  return url.toString();
}

export function InspectorDrawer({
  open,
  signature,
  onClose,
  sample = false,
  kind,
  labelContext,
}: InspectorDrawerProps) {
  const visible = open ?? Boolean(signature);
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [payload, setPayload] = useState<InspectorPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    if (!visible) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
        'button, a[href], summary, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      openerRef.current?.focus();
    };
  }, [visible, onClose]);

  useEffect(() => {
    if (!visible || !signature) {
      setPayload(null);
      setError(null);
      setAdvancedOpen(false);
      return;
    }
    if (sample) {
      setPayload(null);
      setError(null);
      setAdvancedOpen(false);
      return;
    }
    let cancelled = false;
    setPayload(null);
    setError(null);
    setAdvancedOpen(false);
    const load = async () => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const response = await fetch(inspectUrl(signature, kind, labelContext), { credentials: "include" });
        const body = (await response.json()) as InspectorPayload & { error?: string };
        if (!response.ok) {
          throw new Error(body.error || "Could not load this transaction.");
        }
        if (cancelled) return;
        setPayload(body);
        if (body.status !== "indexing" && body.status !== "confirming") return;
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
      }
    };
    load().catch((reason: unknown) => {
      if (!cancelled) {
        setError(reason instanceof Error ? reason.message : "Could not load this transaction.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, signature, sample, kind, labelContext]);

  if (!visible) return null;

  const copySignature = async () => {
    if (!signature) return;
    await navigator.clipboard.writeText(signature);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <>
      <div className={styles.backdrop} onClick={onClose} />
      <div
        ref={drawerRef}
        className={styles.drawer}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <div>
              <DevnetBadge />
              {sample ? <p className={styles.sample}>Sample</p> : null}
              <h2 id={titleId} className={styles.title}>
                {sample ? "Sample transaction" : (payload?.title ?? "Transaction")}
              </h2>
            </div>
            <button ref={closeRef} type="button" className={styles.iconButton} onClick={onClose}>
              Close
            </button>
          </div>
          <div className={styles.meta}>
            <span
              className={
                payload?.status === "confirmed"
                  ? styles.statusConfirmed
                  : payload?.status === "failed"
                    ? styles.statusFailed
                    : styles.statusPending
              }
            >
              {sample ? "Sample" : payload ? statusLabel(payload.status) : "Loading"}
            </span>
            <span>{formatTime(payload?.blockTime ?? null)}</span>
            {signature ? (
              <span className={styles.mono}>
                {shorten(signature, 4, 4)}{" "}
                <button type="button" className={styles.button} onClick={copySignature}>
                  {copied ? "Signature copied" : "Copy signature"}
                </button>
              </span>
            ) : null}
          </div>
        </header>
        <div className={styles.body}>
          {sample ? (
            <p className={styles.summary}>
              Sample lesson. These values are a read-only preview and are not on chain.
            </p>
          ) : null}
          {!sample && error ? <p className={styles.summary}>Error. {error}</p> : null}
          {!sample && !error && !payload ? <p className={styles.summary}>Loading transaction details.</p> : null}
          {!sample && payload ? (
            <>
              <section>
                <h3 className={styles.sectionTitle}>What happened</h3>
                {payload.summary.map((sentence) => (
                  <p key={sentence} className={styles.summary}>
                    {sentence}
                  </p>
                ))}
              </section>
              <section>
                <h3 className={styles.sectionTitle}>Balance changes</h3>
                {payload.balanceChanges.length === 0 ? (
                  <p className={styles.summary}>No confirmed balance changes yet.</p>
                ) : (
                  <ul className={styles.balances}>
                    {payload.balanceChanges.map((row) => (
                      <li key={`${row.label}-${row.asset}-${row.address}`} className={styles.balanceRow}>
                        <div className={styles.balanceHead}>
                          <span>{row.label}</span>
                          <span>{row.assetLabel}</span>
                        </div>
                        <div className={styles.mono}>{row.address}</div>
                        <div className={styles.balanceNums}>
                          <span>
                            Before <span className={styles.mono}>{row.beforeDisplay}</span>
                          </span>
                          <span>
                            After <span className={styles.mono}>{row.afterDisplay}</span>
                          </span>
                          <span>
                            Net <span className={styles.mono}>{row.deltaDisplay}</span>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h3 className={styles.sectionTitle}>Money diagram</h3>
                {payload.diagram.length === 0 ? (
                  <p className={styles.summary}>No funds moved, or the transaction is still indexing.</p>
                ) : (
                  <div className={styles.diagram}>
                    {payload.diagram.map((arrow) => (
                      <div key={`${arrow.fromLabel}-${arrow.toLabel}-${arrow.asset}`} className={styles.arrowRow}>
                        <div className={styles.node}>{arrow.fromLabel}</div>
                        <div className={styles.arrow}>
                          {arrow.amountDisplay}
                          <div>→</div>
                        </div>
                        <div className={styles.node}>{arrow.toLabel}</div>
                      </div>
                    ))}
                    <p className={styles.summary}>
                      {payload.diagram
                        .map((arrow) => `${arrow.fromLabel} sent ${arrow.amountDisplay} to ${arrow.toLabel}`)
                        .join(". ")}
                      .
                    </p>
                  </div>
                )}
              </section>
              <section>
                <h3 className={styles.sectionTitle}>Steps</h3>
                <ol className={styles.steps}>
                  {payload.steps.map((step, index) => (
                    <li key={`${step.programId}-${index}`} className={styles.step}>
                      <div>{step.title}</div>
                      <div className={styles.mono}>{step.programLabel}</div>
                      {step.children.length > 0 ? (
                        <ol className={styles.steps}>
                          {step.children.map((child, childIndex) => (
                            <li key={`${child.programId}-${childIndex}`} className={styles.child}>
                              Nested: {child.title}
                            </li>
                          ))}
                        </ol>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </section>
              <section>
                <h3 className={styles.sectionTitle}>Costs</h3>
                <div className={styles.costs}>
                  {payload.costs.items.map((item) => (
                    <div key={item.label} className={styles.costRow}>
                      <span>{item.label}</span>
                      <span className={styles.mono}>{item.display}</span>
                    </div>
                  ))}
                </div>
              </section>
              <section>
                <button
                  type="button"
                  className={styles.disclosure}
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((value) => !value)}
                >
                  Advanced
                </button>
                {advancedOpen ? (
                  <div className={styles.advanced}>
                    <div>Fee payer: <span className={styles.mono}>{payload.advanced.feePayer}</span></div>
                    <div>Signers: <span className={styles.mono}>{payload.advanced.signers.join(", ")}</span></div>
                    <div>Slot: <span className={styles.mono}>{payload.slot ?? "—"}</span></div>
                    <div>Recent blockhash: <span className={styles.mono}>{payload.advanced.recentBlockhash}</span></div>
                    <div>Program IDs: <span className={styles.mono}>{payload.advanced.programIds.join(", ")}</span></div>
                    <pre className={styles.pre}>{payload.advanced.logs.join("\n")}</pre>
                    <pre className={styles.pre}>{JSON.stringify(payload.advanced.raw, null, 2)}</pre>
                    <div className={styles.links}>
                      {payload.links.accounts.map((account) => (
                        <span key={account.address}>
                          {account.label}{" "}
                          <a href={account.explorer} target="_blank" rel="noopener noreferrer">
                            Explorer Devnet
                          </a>{" "}
                          <a href={account.solscan} target="_blank" rel="noopener noreferrer">
                            Solscan Devnet
                          </a>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
              <section className={styles.links}>
                <a href={payload.links.explorerTx} target="_blank" rel="noopener noreferrer">
                  Open in Solana Explorer (Devnet)
                </a>
                <a href={payload.links.solscanTx} target="_blank" rel="noopener noreferrer">
                  Open in Solscan (Devnet)
                </a>
              </section>
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}
