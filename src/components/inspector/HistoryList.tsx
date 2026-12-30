"use client";

import { useEffect, useState } from "react";
import type { HistoryListItem, HistoryListResponse, LabelContext } from "@/lib/inspect/types";
import { InspectorDrawer } from "./InspectorDrawer";
import styles from "./inspector.module.css";

export type HistoryListProps = {
  labelContext?: LabelContext;
};

export function HistoryList({ labelContext }: HistoryListProps) {
  const [items, setItems] = useState<HistoryListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openSignature, setOpenSignature] = useState<string | null>(null);
  const [openKind, setOpenKind] = useState<HistoryListItem["kind"] | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/history", { credentials: "include" })
      .then(async (response) => {
        const body = (await response.json()) as HistoryListResponse & { error?: string };
        if (response.status === 401) {
          throw new Error("Confirm this wallet to see history.");
        }
        if (!response.ok) {
          throw new Error(body.error || "History is unavailable.");
        }
        if (!cancelled) setItems(body.items);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "History is unavailable.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.history}>
      <h2>History</h2>
      {error ? <p className={styles.empty}>{error}</p> : null}
      {loading ? <p className={styles.empty}>Loading receipts.</p> : null}
      {!loading && !error && items.length === 0 ? (
        <p className={styles.empty}>No receipts yet. The next confirmed action posts the first one.</p>
      ) : null}
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={styles.rowButton}
          onClick={() => {
            setOpenSignature(item.signature);
            setOpenKind(item.kind);
          }}
        >
          <span>{item.title}</span>
          <span>{item.status}</span>
          <span className={styles.mono}>{item.shortSignature}</span>
          <span>See what happened</span>
        </button>
      ))}
      <InspectorDrawer
        open={openSignature !== null}
        signature={openSignature}
        kind={openKind}
        labelContext={labelContext}
        onClose={() => {
          setOpenSignature(null);
          setOpenKind(undefined);
        }}
      />
    </div>
  );
}
