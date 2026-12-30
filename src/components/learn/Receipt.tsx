"use client";

import styles from "./learn.module.css";

export type ReceiptModel = {
  title: string;
  body: string;
  nextLabel?: string;
  signature?: string | null;
  failed?: boolean;
};

type ReceiptProps = {
  receipt: ReceiptModel;
  sample?: boolean;
  onInspect: () => void;
  onNext?: () => void;
  onRetry?: () => void;
};

export function Receipt({ receipt, sample, onInspect, onNext, onRetry }: ReceiptProps) {
  return (
    <div className={styles.receiptBar} role="status">
      <div>
        <strong>
          {sample ? "Sample · " : ""}
          {receipt.title}
        </strong>
        <p className={styles.body}>{receipt.body}</p>
      </div>
      <div className={styles.row}>
        {receipt.signature || receipt.failed ? (
          <button type="button" className={styles.secondary} onClick={onInspect}>
            See what happened
          </button>
        ) : null}
        {receipt.failed && onRetry ? (
          <button type="button" className={styles.secondary} onClick={onRetry}>
            Try again
          </button>
        ) : null}
        {receipt.nextLabel && onNext ? (
          <button type="button" className={styles.primary} style={{ width: "auto" }} onClick={onNext}>
            {receipt.nextLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
