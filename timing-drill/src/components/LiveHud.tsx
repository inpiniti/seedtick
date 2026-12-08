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
  variant?: "strip" | "panel";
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

export function LiveHud({
  active,
  pnlPct,
  pnlKrw,
  holdingBars,
  remainingBars,
  beatMs,
  paused,
  variant = "strip",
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
        { x: -12, opacity: 0, scale: 0.97 },
        { x: 0, opacity: 1, scale: 1, duration: 0.32, ease: EASE.slide, clearProps: "transform" },
      );
    },
    { dependencies: [active] },
  );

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

  if (!active) {
    if (variant !== "panel") return null;
    return (
      <div className="hud-panel empty" aria-label="보유 중인 포지션 없음">
        <span className="hud-panel-title">포지션</span>
        <strong className="hud-panel-empty-value">대기 중</strong>
        <span className="hud-panel-empty-note">매수하면 실시간 손익을 보여드려요</span>
        <span className="hud-panel-empty-ghost" aria-hidden="true">
          +0.00%
        </span>
      </div>
    );
  }

  const tone = pnlPct > 0 ? "up" : pnlPct < 0 ? "down" : "";
  const urgent = remainingBars !== null && remainingBars <= 15;
  const countdownWidth =
    remainingBars === null ? 0 : Math.max(4, Math.min(100, (remainingBars / 30) * 100));
  const beatStyle = { "--beat-ms": `${beatMs}ms` } as CSSProperties;

  if (variant === "panel") {
    return (
      <div
        ref={stripRef}
        className={`hud-panel ${tone} ${urgent ? "urgent" : ""} ${paused ? "paused" : ""}`.trim()}
      >
        <div className="hud-panel-head">
          <span className="hud-label">
            <span className="hud-beat" style={beatStyle} aria-hidden="true" />
            보유 중
          </span>
          <span className="hud-bars" translate="no">{holdingBars}봉째</span>
        </div>
        <strong className="hud-pct" translate="no" ref={pctRef}>
          {pctFormat(pnlPct)}
        </strong>
        <div className="hud-panel-meta">
          <span className="hud-money" translate="no" ref={moneyRef}>
            {moneyFormat(pnlKrw)}
          </span>
        </div>
        {remainingBars !== null && (
          <span className="hud-countdown">
            <span className="hud-countdown-label">
              자동 청산까지 <strong translate="no">{remainingBars}봉</strong>
            </span>
            <span className="hud-countdown-track">
              <i style={{ width: `${countdownWidth}%` }} />
            </span>
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      ref={stripRef}
      className={`hud-strip ${tone} ${urgent ? "urgent" : ""} ${paused ? "paused" : ""}`.trim()}
    >
      <span className="hud-beat" style={beatStyle} aria-hidden="true" />
      <span className="hud-label">보유 중</span>
      <strong className="hud-pct" translate="no" ref={pctRef}>
        {pctFormat(pnlPct)}
      </strong>
      <span className="hud-money" translate="no" ref={moneyRef}>
        {moneyFormat(pnlKrw)}
      </span>
      <span className="hud-bars" translate="no">{holdingBars}봉째</span>
      {remainingBars !== null && (
        <span className="hud-countdown">
          <span className="hud-countdown-label">
            남은 <strong translate="no">{remainingBars}봉</strong>
          </span>
          <span className="hud-countdown-track">
            <i style={{ width: `${countdownWidth}%` }} />
          </span>
        </span>
      )}
    </div>
  );
}
