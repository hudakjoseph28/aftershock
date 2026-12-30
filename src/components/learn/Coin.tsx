"use client";

import { artworkById } from "./artwork";
import styles from "./learn.module.css";

type CoinProps = {
  artworkId: string;
  ticker: string;
  name?: string;
  size?: number;
  state: "preview" | "live" | "sample";
};

export function Coin({ artworkId, ticker, name, size = 160, state }: CoinProps) {
  const art = artworkById(artworkId);
  const label = ticker.trim() ? ticker.trim().toUpperCase() : "TICKER";
  const ring = state === "live" ? styles.coinRingLive : styles.coinRingPreview;
  const fontSize = label.length > 6 ? Math.max(9, size * 0.07) : Math.max(10, size * 0.09);

  return (
    <figure className={styles.coinFigure} style={{ width: size }}>
      <div
        className={`${styles.coin} ${ring}`}
        style={{ width: size, height: size }}
        role="img"
        aria-label={`${name || "Coin"} ${label}${state === "preview" ? ", Preview" : ""}${
          state === "sample" ? ", Sample" : ""
        }`}
      >
        <span className={styles.coinRim} />
        <span className={styles.coinBevel} />
        <span className={styles.coinFace}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={art.src} alt="" className={styles.coinArt} />
          <span className={styles.coinBand} style={{ fontSize }}>
            {label}
          </span>
        </span>
      </div>
      {name ? <figcaption className={styles.coinName}>{name}</figcaption> : null}
    </figure>
  );
}
