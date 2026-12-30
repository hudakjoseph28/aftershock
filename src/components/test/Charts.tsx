"use client";

import type { CurvePoint, FeePoint } from "@/components/test/types";
import { formatFeeBps, formatPriceSol } from "@/components/test/format";

type CurveChartProps = {
  points: CurvePoint[];
  badge: string;
  caption: string;
  currentPrice?: string;
  currentQuote?: string;
  estimatePrice?: string;
  compact?: boolean;
};

export function CurveChart({
  points,
  badge,
  caption,
  currentPrice,
  currentQuote,
  estimatePrice,
  compact = false,
}: CurveChartProps) {
  const width = compact ? 220 : 560;
  const height = compact ? 88 : 240;
  const pad = compact ? 8 : 28;
  const xs = points.map((point) => Number(point.quoteSol));
  const ys = points.map((point) => Number(point.priceSol));
  const minX = Math.min(...xs, 0);
  const maxX = Math.max(...xs, 0.0001);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys, minY * 1.01);
  const xScale = (value: number) => pad + ((value - minX) / (maxX - minX || 1)) * (width - pad * 2);
  const yScale = (value: number) => height - pad - ((value - minY) / (maxY - minY || 1)) * (height - pad * 2);
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${xScale(Number(point.quoteSol))} ${yScale(Number(point.priceSol))}`)
    .join(" ");
  const currentX = currentQuote ? xScale(Number(currentQuote)) : null;
  const currentY = currentPrice ? yScale(Number(currentPrice)) : null;
  const estimateY = estimatePrice ? yScale(Number(estimatePrice)) : null;

  return (
    <figure className="m-0">
      <div className="mb-2 flex items-center justify-between gap-3">
        <figcaption className="text-sm text-ink">{caption}</figcaption>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium tracking-wide ${
            badge === "Live" ? "bg-green-wash text-green" : "bg-vermilion/10 text-vermilion"
          }`}
        >
          {badge}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={caption}>
        <rect x="0" y="0" width={width} height={height} fill="var(--surface)" />
        {!compact && (
          <>
            <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="var(--ink)" strokeOpacity="0.12" />
            <line x1={pad} y1={pad} x2={pad} y2={height - pad} stroke="var(--ink)" strokeOpacity="0.12" />
          </>
        )}
        <path d={path} fill="none" stroke="var(--cobalt)" strokeWidth={compact ? 2 : 2.5} />
        {currentX !== null && currentY !== null && (
          <>
            <circle cx={currentX} cy={currentY} r={compact ? 3 : 5} fill="var(--ink)" stroke="var(--cobalt)" strokeWidth="2" />
            {!compact && currentPrice && (
              <text x={Math.min(currentX + 8, width - 120)} y={Math.max(currentY - 8, 16)} fill="var(--ink)" fontSize="11" fontFamily="var(--font-geist-mono)">
                {formatPriceSol(currentPrice)} SOL
              </text>
            )}
          </>
        )}
        {estimateY !== null && currentX !== null && (
          <circle cx={currentX} cy={estimateY} r="4" fill="var(--vermilion)" />
        )}
      </svg>
    </figure>
  );
}

export function FeeChart({
  points,
  badge,
  compact = false,
}: {
  points: FeePoint[];
  badge: string;
  compact?: boolean;
}) {
  const width = compact ? 220 : 560;
  const height = compact ? 72 : 160;
  const pad = compact ? 8 : 28;
  const maxX = Math.max(...points.map((point) => point.seconds), 1);
  const maxY = Math.max(...points.map((point) => point.feeBps), 1);
  const xScale = (value: number) => pad + (value / maxX) * (width - pad * 2);
  const yScale = (value: number) => height - pad - (value / maxY) * (height - pad * 2);
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${xScale(point.seconds)} ${yScale(point.feeBps)}`)
    .join(" ");

  return (
    <figure className="m-0">
      <div className="mb-2 flex items-center justify-between gap-3">
        <figcaption className="text-sm text-ink">Fee over time</figcaption>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            badge === "Live" ? "bg-green-wash text-green" : "bg-vermilion/10 text-vermilion"
          }`}
        >
          {badge}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Fee over time">
        <rect x="0" y="0" width={width} height={height} fill="var(--surface)" />
        <path d={path} fill="none" stroke="var(--cobalt)" strokeWidth={compact ? 2 : 2.5} />
        {!compact && (
          <text x={pad} y={16} fill="var(--ink)" fontSize="11" fontFamily="var(--font-geist-mono)">
            {formatFeeBps(points[0]?.feeBps ?? 0)}
          </text>
        )}
      </svg>
    </figure>
  );
}
