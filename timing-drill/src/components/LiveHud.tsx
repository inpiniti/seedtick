import { useEffect, useRef, type CSSProperties } from "react";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { useOdometer } from "../motion/useOdometer";

interface LiveHudProps {
  active: boolean;
  pnlPct: number;
  pnlKrw: number;
  holdingBars: number;
  remainingBars: number | null;
  beatMs: number;
  paused: boolean;
}

const pctFormat = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
const moneyFormat = (value: number) =>
  `${value > 0 ? "+" : ""}${Math.round(value).toLocaleString("ko-KR")}원`;

function milestoneBucket(pct: number): number {
  const sign = pct > 0 ? 1 : pct < 0 ? -1 : 0;
  const abs = Math.abs(pct);
  if (abs >= 20) return sign * 4;
  if (abs >= 10) return sign * 3;
  if (abs >= 5) return sign * 2;
  return sign;
}

/**
 * 보유 중 실시간 손익 상태 바.
 * 차트 캔버스 밖 상단 툴바에 붙어 캔들·이평선·가격축을 가리지 않는다.
 */
export function LiveHud({
  active,
  pnlPct,
  pnlKrw,
  holdingBars,
  remainingBars,
  beatMs,
  paused,
}: LiveHudProps) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const pctRef = useOdometer(pnlPct, pctFormat);
  const moneyRef = useOdometer(pnlKrw, moneyFormat);
  const prevBucketRef = useRef<number | null>(null);

  useGSAP(
    () => {
      if (!active || !stripRef.current || prefersReducedMotion()) return;
      gsap.fromTo(
        stripRef.current,
        { x: -14, opacity: 0, scale: 0.96 },
        { x: 0, opacity: 1, scale: 1, duration: 0.34, ease: EASE.slide, clearProps: "transform" },
      );
    },
    { dependencies: [active] },
  );

  // 부호 반전이나 ±5% / ±10% / ±20% 구간 돌파 시 수익률 숫자가 살짝 튀며 변화를 알린다.
  useEffect(() => {
    if (!active) {
      prevBucketRef.current = null;
      return;
    }
    const bucket = milestoneBucket(pnlPct);
    const prev = prevBucketRef.current;
    prevBucketRef.current = bucket;
    if (prev !== null && prev !== bucket && pctRef.current && !prefersReducedMotion()) {
      gsap.fromTo(
        pctRef.current,
        { scale: 1.18 },
        { scale: 1, duration: 0.32, ease: EASE.slam, clearProps: "transform" },
      );
    }
  }, [active, pnlPct, pctRef]);

  if (!active) return null;

  const tone = pnlPct > 0 ? "up" : pnlPct < 0 ? "down" : "";
  const urgent = remainingBars !== null && remainingBars <= 15;
  const countdownWidth =
    remainingBars === null ? 0 : Math.max(4, Math.min(100, (remainingBars / 30) * 100));
  const beatStyle = { "--beat-ms": `${beatMs}ms` } as CSSProperties;

  return (
    <div
      ref={stripRef}
      className={`hud-strip ${tone} ${urgent ? "urgent" : ""} ${paused ? "paused" : ""}`}
    >
      <span className="hud-beat" style={beatStyle} aria-hidden="true" />
      <span className="hud-label">보유 중</span>
      <strong className="hud-pct" ref={pctRef}>
        {pctFormat(pnlPct)}
      </strong>
      <span className="hud-money" ref={moneyRef}>
        {moneyFormat(pnlKrw)}
      </span>
      <span className="hud-bars">{holdingBars}봉째</span>
      {remainingBars !== null && (
        <span className="hud-countdown">
          <span className="hud-countdown-label">
            자동 청산까지 <strong>{remainingBars}봉</strong>
          </span>
          <span className="hud-countdown-track">
            <i style={{ width: `${countdownWidth}%` }} />
          </span>
        </span>
      )}
    </div>
  );
}
