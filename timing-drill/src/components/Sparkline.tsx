import { useEffect, useId, useRef } from "react";
import { t, useLocale } from "../i18n";
import { gsap, motionDuration } from "../motion/gsapSetup";

interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
  className?: string;
  ariaLabel?: string;
  /** sweep: 전체를 좌→우로 그린다. append: 직전 길이에서 끝까지 연장한다. none: 즉시 표시. */
  animateMode?: "sweep" | "append" | "none";
}

/** 세션 트래커·완주 대시보드에서 쓰는 가벼운 SVG 추이 곡선. */
export function Sparkline({
  values,
  width = 300,
  height = 72,
  color = "var(--primary)",
  fill = true,
  className = "",
  ariaLabel,
  animateMode = "none",
}: SparklineProps) {
  useLocale();
  const gradientId = useId().replace(/:/g, "");
  const clipId = `${gradientId}-clip`;
  const clipRef = useRef<SVGRectElement | null>(null);
  const previousLengthRef = useRef(0);
  const clean = values.filter((value) => Number.isFinite(value));
  const length = clean.length;
  const lastValue = length > 0 ? clean[length - 1] : 0;

  useEffect(() => {
    const rect = clipRef.current;
    if (!rect) return;
    if (length < 2 || animateMode === "none" || motionDuration(0.001) === 0) {
      gsap.set(rect, { attr: { width } });
      previousLengthRef.current = length;
      return;
    }
    const previous = previousLengthRef.current;
    previousLengthRef.current = length;
    const from =
      animateMode === "append" && previous >= 2 && previous <= length
        ? ((previous - 1) / (length - 1)) * width
        : 0;
    gsap.fromTo(
      rect,
      { attr: { width: Math.max(0, from) } },
      {
        attr: { width },
        duration: animateMode === "append" ? 0.34 : 0.72,
        ease: "power2.out",
        overwrite: true,
        onComplete: () => gsap.set(rect, { attr: { width } }),
      },
    );
  }, [length, lastValue, width, animateMode]);

  if (length < 2) {
    return <div className={`sparkline-empty ${className}`.trim()}>{t("sparkline.empty")}</div>;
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
      aria-label={ariaLabel ?? t("tracker.assetTrend")}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
        <clipPath id={clipId}>
          <rect ref={clipRef} x="0" y="0" width={width} height={height} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {fill && <path d={area} fill={`url(#${gradientId})`} />}
        <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <circle cx={lastX} cy={lastY} r="3" fill={color} />
      </g>
      {animateMode !== "none" && (
        <circle
          key={`ping-${length}-${lastValue}`}
          className="sparkline-ping"
          cx={lastX}
          cy={lastY}
          r="3"
          fill={color}
          aria-hidden="true"
        />
      )}
    </svg>
  );
}
