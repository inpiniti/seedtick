import type { DecisionResult } from "../types";

interface RevealPanelProps {
  result: DecisionResult;
  onNext: () => void;
  onRestart: () => void;
}

function signed(value: number, suffix = ""): string {
  return `${value > 0 ? "+" : ""}${value.toLocaleString("ko-KR")}${suffix}`;
}

function signedPct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

export function RevealPanel({ result, onNext, onRestart }: RevealPanelProps) {
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  const pnlTone = result.pnl_pct > 0 ? "up" : result.pnl_pct < 0 ? "down" : "";
  // 구버전 분석기는 game_days를 보내지 않는다. 누적 일수와 같은 최소 1일 기준을 쓴다.
  const usedDays = Math.max(1, result.game_days);
  const turnReturnText = result.instant
    ? "반영 없음"
    : isSell
      ? signedPct(result.pnl_pct)
      : "0.00%";
  const turnMoneyText = result.instant
    ? "기록에 반영하지 않아요"
    : isSell
      ? `${signed(result.pnl_krw)}원`
      : "진입하지 않았어요";

  return (
    <section className="reveal" aria-label="해답">
      <div className="reveal-grid">
        <div className="reveal-item">
          <span className="reveal-label">이번 턴 수익률</span>
          <strong className={`reveal-value ${pnlTone}`}>{turnReturnText}</strong>
          <span className="reveal-sub">{turnMoneyText}</span>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">소모한 기간</span>
          <strong className="reveal-value">
            {result.instant ? "—" : `${usedDays.toLocaleString("ko-KR")}거래일`}
          </strong>
          <span className="reveal-sub">
            {result.instant
              ? "기록에 반영하지 않아요"
              : isSell
                ? `그중 보유 ${result.holding_bars}거래일`
                : "매수 없이 관망"}
          </span>
        </div>
      </div>

      <div className="reveal-actions">
        <button type="button" className="action-button primary next-button" onClick={onNext}>
          다음 라운드 시작하기 <kbd>Enter</kbd>
        </button>
        <button type="button" className="action-button ghost finish-restart" onClick={onRestart}>
          새 챌린지 시작하기
        </button>
      </div>
    </section>
  );
}
