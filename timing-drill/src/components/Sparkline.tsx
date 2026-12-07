import { useId } from "react";

interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
  className?: string;
  ariaLabel?: string;
}

/** 세션 트래커·완주 대시보드에서 쓰는 가벼운 SVG 추이 곡선. */
export function Sparkline({
  values,
  width = 300,
  height = 72,
  color = "var(--primary)",
  fill = true,
  className = "",
  ariaLabel = "추이 곡선",
}: SparklineProps) {
  const gradientId = useId().replace(/:/g, "");
  const clean = values.filter((value) => Number.isFinite(value));
  if (clean.length < 2) {
    return <div className={`sparkline-empty ${className}`.trim()}>기록이 쌓이면 곡선이 그려져요</div>;
  }

  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const pad = 6;
  const pointX = (index: number) => (index / (clean.length - 1)) * width;
  const pointY = (value: number) => height - pad - ((value - min) / span) * (height - pad * 2);
  const line = clean
    .map((value, index) => `${index === 0 ? "M" : "L"}${pointX(index).toFixed(1)},${pointY(value).toFixed(1)}`)
    .join(" ");
  const area = `${line} L${width.toFixed(1)},${height} L0,${height} Z`;
  const lastX = pointX(clean.length - 1);
  const lastY = pointY(clean[clean.length - 1]);

  return (
    <svg
      className={`sparkline ${className}`.trim()}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={area} fill={`url(#${gradientId})`} />}
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <circle cx={lastX} cy={lastY} r="3" fill={color} />
    </svg>
  );
}
