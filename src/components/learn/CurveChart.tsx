"use client";

import styles from "./learn.module.css";

export type CurvePoint = { x: number; y: number };

type CurveChartProps = {
  points: CurvePoint[];
  markerX?: number | null;
  markerY?: number | null;
  ghostX?: number | null;
  label: "Preview" | "Sample" | "Live";
  caption: string;
};

export function previewCurvePoints(count = 32): CurvePoint[] {
  const points: CurvePoint[] = [];
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    points.push({ x: t, y: t * t * 0.85 + t * 0.15 });
  }
  return points;
}

export function CurveChart({
  points,
  markerX,
  markerY,
  ghostX,
  label,
  caption,
}: CurveChartProps) {
  const width = 560;
  const height = 220;
  const pad = { l: 36, r: 16, t: 16, b: 28 };
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const path = points
    .map((point, index) => {
      const x = pad.l + point.x * innerW;
      const y = pad.t + (1 - point.y) * innerH;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  const marker =
    markerX != null && markerY != null
      ? {
          x: pad.l + markerX * innerW,
          y: pad.t + (1 - markerY) * innerH,
        }
      : null;
  const ghost =
    ghostX != null
      ? {
          x: pad.l + ghostX * innerW,
          y: pad.t + (1 - (points[Math.round(ghostX * (points.length - 1))]?.y ?? 0)) * innerH,
        }
      : null;

  return (
    <figure className={styles.chart}>
      <div className={styles.chartHead}>
        <strong>Bonding curve</strong>
        <span className={styles.stamp}>{label}</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label} bonding curve. ${caption}`}>
        <rect x="0" y="0" width={width} height={height} fill="#FFFDF7" />
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={height - pad.b} stroke="#14213D" strokeOpacity="0.2" />
        <line
          x1={pad.l}
          y1={height - pad.b}
          x2={width - pad.r}
          y2={height - pad.b}
          stroke="#14213D"
          strokeOpacity="0.2"
        />
        <path d={path} fill="none" stroke="#3157E8" strokeWidth="2.5" />
        {ghost ? (
          <circle cx={ghost.x} cy={ghost.y} r="5" fill="#3157E8" fillOpacity="0.35" />
        ) : null}
        {marker ? (
          <>
            <circle cx={marker.x} cy={marker.y} r="7" fill="#FFFDF7" stroke="#3157E8" strokeWidth="2" />
            <circle cx={marker.x} cy={marker.y} r="3" fill="#14213D" />
          </>
        ) : null}
        <text x={pad.l} y={height - 8} fill="#14213D" fontSize="11">
          Tokens sold from the pool
        </text>
        <text x="8" y="18" fill="#14213D" fontSize="11">
          SOL
        </text>
      </svg>
      <figcaption className={styles.caption}>{caption}</figcaption>
    </figure>
  );
}
