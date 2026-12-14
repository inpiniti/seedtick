import { useEffect, useRef, type CSSProperties } from "react";
import { formatSignedKrw, formatSignedPct, t, useLocale } from "../i18n";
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

const pctFormat = (value: number) => formatSignedPct(value);
const moneyFormat = (value: number) => formatSignedKrw(value);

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
  useLocale();
  const stripRef = useRef<HTMLDivElement | null>(null);
  // 숫자 트윈이 봉 박자보다 길면 화면상 숫자가 봉 뒤에 처진다. 박자에 맞춰 짧게 끝낸다.
  const tweenSeconds = beatMs > 0 ? Math.min(0.72, (beatMs / 1000) * 0.3) : 0.72;
  const pctRef = useOdometer(pnlPct, pctFormat, undefined, tweenSeconds);
  const moneyRef = useOdometer(pnlKrw, moneyFormat, undefined, tweenSeconds);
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
      <div className="hud-panel empty" aria-label={t("hud.noPositionAria")}>
        <span className="hud-panel-title">{t("hud.position")}</span>
        <strong className="hud-panel-empty-value">{t("hud.waiting")}</strong>
        <span className="hud-panel-empty-note">{t("hud.emptyNote")}</span>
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
            {t("hud.holding")}
          </span>
          <span className="hud-bars" translate="no">{t("hud.barCount", { count: holdingBars })}</span>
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
              {t("hud.autoExit", { count: remainingBars })}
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
      <span className="hud-label">{t("hud.holding")}</span>
      <strong className="hud-pct" translate="no" ref={pctRef}>
        {pctFormat(pnlPct)}
      </strong>
      <span className="hud-money" translate="no" ref={moneyRef}>
        {moneyFormat(pnlKrw)}
      </span>
      <span className="hud-bars" translate="no">{t("hud.barCount", { count: holdingBars })}</span>
      {remainingBars !== null && (
        <span className="hud-countdown">
          <span className="hud-countdown-label">
            {t("hud.remaining", { count: remainingBars })}
          </span>
          <span className="hud-countdown-track">
            <i style={{ width: `${countdownWidth}%` }} />
          </span>
        </span>
      )}
    </div>
  );
}
