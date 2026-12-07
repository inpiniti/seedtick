import type { CSSProperties } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useOdometer } from "../motion/useOdometer";

interface LiveHudProps {
  active: boolean;
  pnlPct: number;
  pnlKrw: number;
  holdingBars: number;
  remainingBars: number | null;
  beatMs: number;
  paused: boolean;
  /** 접힌 상태에서는 차트 위가 아닌 툴바에 작은 알약 형태로 붙는다. */
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

const pctFormat = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
const moneyFormat = (value: number) =>
  `${value > 0 ? "+" : ""}${Math.round(value).toLocaleString("ko-KR")}원`;

/** 보유 중 실시간 손익 HUD. 접으면 툴바에 작게 표시해 차트를 가리지 않는다. */
export function LiveHud({
  active,
  pnlPct,
  pnlKrw,
  holdingBars,
  remainingBars,
  beatMs,
  paused,
  collapsed,
  onToggleCollapsed,
}: LiveHudProps) {
  const pctRef = useOdometer(pnlPct, pctFormat);
  const moneyRef = useOdometer(pnlKrw, moneyFormat);
  if (!active) return null;

  const tone = pnlPct > 0 ? "up" : pnlPct < 0 ? "down" : "";
  const urgent = remainingBars !== null && remainingBars <= 15;
  const countdownWidth =
    remainingBars === null ? 0 : Math.max(4, Math.min(100, (remainingBars / 30) * 100));
  const beatStyle = { "--beat-ms": `${beatMs}ms` } as CSSProperties;

  if (collapsed) {
    return (
      <div className={`hud-dock ${tone}`}>
        <span className="hud-beat" style={beatStyle} aria-hidden="true" />
        <span className="hud-dock-label">보유 중</span>
        <strong className="hud-dock-pct" ref={pctRef}>
          {pctFormat(pnlPct)}
        </strong>
        <button
          type="button"
          className="hud-toggle"
          onClick={onToggleCollapsed}
          aria-label="실시간 현황 펼치기"
          aria-expanded={false}
          title="실시간 현황 펼치기"
        >
          <ChevronUp size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className={`live-hud ${tone} ${urgent ? "urgent" : ""} ${paused ? "paused" : ""}`}>
      <div className="hud-head">
        <span className="hud-beat" style={beatStyle} aria-hidden="true" />
        <span className="hud-label">보유 중</span>
        <strong className="hud-pct" ref={pctRef}>
          {pctFormat(pnlPct)}
        </strong>
        <button
          type="button"
          className="hud-toggle"
          onClick={onToggleCollapsed}
          aria-label="실시간 현황 접기"
          aria-expanded={true}
          title="차트가 가려질 때 접기"
        >
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="hud-sub">
        <span className="hud-money" ref={moneyRef}>
          {moneyFormat(pnlKrw)}
        </span>
        <span className="hud-bars">{holdingBars}봉째</span>
      </div>
      {remainingBars !== null && (
        <div className="hud-countdown">
          <div className="hud-countdown-label">
            <span>자동 청산까지</span>
            <strong>{remainingBars}봉</strong>
          </div>
          <div className="hud-countdown-track">
            <i style={{ width: `${countdownWidth}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
