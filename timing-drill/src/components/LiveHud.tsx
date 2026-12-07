import type { CSSProperties } from "react";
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
  const pctRef = useOdometer(pnlPct, pctFormat);
  const moneyRef = useOdometer(pnlKrw, moneyFormat);
  if (!active) return null;

  const tone = pnlPct > 0 ? "up" : pnlPct < 0 ? "down" : "";
  const urgent = remainingBars !== null && remainingBars <= 15;
  const countdownWidth =
    remainingBars === null ? 0 : Math.max(4, Math.min(100, (remainingBars / 30) * 100));
  const beatStyle = { "--beat-ms": `${beatMs}ms` } as CSSProperties;

  return (
    <div className={`hud-strip ${tone} ${urgent ? "urgent" : ""} ${paused ? "paused" : ""}`}>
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
