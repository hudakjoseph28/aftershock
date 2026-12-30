type CoinState = "preview" | "live";

type CoinProps = {
  ticker?: string;
  size?: number;
  state?: CoinState;
  name?: string;
  className?: string;
};

function tickerLabel(ticker?: string) {
  const value = ticker?.trim().toUpperCase() ?? "";
  return value.length > 0 ? value.slice(0, 8) : "····";
}

function tickerSize(label: string, size: number) {
  if (label.length >= 7) return Math.max(9, size * 0.07);
  if (label.length >= 5) return Math.max(10, size * 0.085);
  return Math.max(11, size * 0.1);
}

export function Coin({
  ticker,
  size = 280,
  state = "preview",
  name,
  className,
}: CoinProps) {
  const label = tickerLabel(ticker);
  const ringPad = 12;
  const box = size + ringPad * 2;
  const cx = box / 2;
  const cy = box / 2;
  const faceR = size / 2 - size * 0.12;
  const clipId = `coin-face-${size}-${label}-${state}`;
  const alt = name
    ? `${name} (${label})${state === "preview" ? ", preview" : ""}`
    : `Coin ${label}${state === "preview" ? ", preview" : ""}`;

  return (
    <figure className={`m-0 flex flex-col items-center gap-3 ${className ?? ""}`}>
      <svg
        width={box}
        height={box + 10}
        viewBox={`0 0 ${box} ${box + 10}`}
        className="h-auto w-[168px] sm:w-[280px]"
        role="img"
        aria-label={alt}
      >
        <defs>
          <clipPath id={clipId}>
            <circle cx={cx} cy={cy} r={faceR} />
          </clipPath>
        </defs>
        <ellipse
          cx={cx}
          cy={cy + size * 0.46}
          rx={size * 0.34}
          ry={size * 0.05}
          fill="rgba(20, 33, 61, 0.12)"
        />
        {state === "preview" ? (
          <circle
            cx={cx}
            cy={cy}
            r={size / 2 + 6}
            fill="none"
            stroke="#3157E8"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        ) : (
          <circle
            cx={cx}
            cy={cy}
            r={size / 2 + 5}
            fill="none"
            stroke="#3157E8"
            strokeWidth="2"
          />
        )}
        <circle cx={cx} cy={cy} r={size / 2} fill="#14213D" />
        <circle
          cx={cx}
          cy={cy}
          r={size / 2 - size * 0.055}
          fill="none"
          stroke="#3157E8"
          strokeWidth={Math.max(2, size * 0.018)}
        />
        <circle cx={cx} cy={cy} r={faceR} fill="#FFFDF7" />
        <path
          d={`M ${cx - size * 0.22} ${cy - size * 0.28} A ${size * 0.38} ${size * 0.38} 0 0 1 ${cx} ${cy - size * 0.38}`}
          fill="none"
          stroke="rgba(255, 253, 247, 0.75)"
          strokeWidth={Math.max(1.5, size * 0.012)}
          strokeLinecap="round"
        />
        <g clipPath={`url(#${clipId})`}>
          <circle
            cx={cx}
            cy={cy - size * 0.06}
            r={size * 0.16}
            fill="none"
            stroke="#14213D"
            strokeWidth={size * 0.018}
          />
          <circle
            cx={cx}
            cy={cy - size * 0.06}
            r={size * 0.1}
            fill="none"
            stroke="#3157E8"
            strokeWidth={size * 0.016}
          />
          <circle cx={cx} cy={cy - size * 0.06} r={size * 0.035} fill="#14213D" />
          <path
            d={`M ${cx} ${cy - size * 0.22} V ${cy - size * 0.26}`}
            stroke="#3157E8"
            strokeWidth={size * 0.016}
            strokeLinecap="round"
          />
          <rect
            x={cx - faceR}
            y={cy + size * 0.16}
            width={faceR * 2}
            height={size * 0.28}
            fill="#14213D"
          />
        </g>
        <text
          x={cx}
          y={cy + size * 0.28}
          textAnchor="middle"
          fill="#FFFDF7"
          className="font-mono"
          fontSize={tickerSize(label, size)}
          letterSpacing={label.length > 5 ? "0.04em" : "0.12em"}
        >
          {label}
        </text>
      </svg>
      {state === "preview" ? (
        <figcaption className="font-sans text-[12px] font-medium tracking-[0.08em] text-cobalt uppercase">
          Preview
        </figcaption>
      ) : null}
    </figure>
  );
}
