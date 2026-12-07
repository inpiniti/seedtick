import type { EquityPoint } from "../analytics";
import type { DecisionAction, RoundSummary } from "../types";
import { Sparkline } from "./Sparkline";

interface SessionTrackerProps {
  equityCurve: EquityPoint[];
  history: RoundSummary[];
  winRatePct: number;
  tradesCount: number;
  roundsPlayed: number | null;
  cumulativeDays: number;
  targetDays: number;
}

const ACTION_LABEL: Record<DecisionAction, string> = {
  SELL: "매도",
  PASS: "패스",
  AUTO_SELL: "자동 매도",
  AUTO_PASS: "자동 패스",
};

function signedPct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

/** 데스크탑 우측 사이드바 하단: 자산 추이·최근 라운드·단축키 요약. */
export function SessionTracker({
  equityCurve,
  history,
  winRatePct,
  tradesCount,
  roundsPlayed,
  cumulativeDays,
  targetDays,
}: SessionTrackerProps) {
  const progress = targetDays > 0 ? Math.min(100, (cumulativeDays / targetDays) * 100) : 0;
  const recent = [...history].slice(-4).reverse();
  const curve = equityCurve.map((point) => point.returnPct);
  const lastReturn = curve.length > 0 ? curve[curve.length - 1] : 0;
  const curveColor = lastReturn > 0 ? "var(--up)" : lastReturn < 0 ? "var(--down)" : "var(--primary)";

  return (
    <section className="session-tracker" aria-label="세션 추적기">
      <div className="tracker-head">
        <span className="tracker-title">SESSION TRACKER</span>
        <span className="tracker-days">
          {cumulativeDays.toLocaleString("ko-KR")} / {targetDays.toLocaleString("ko-KR")}일
        </span>
      </div>

      <div className="tracker-progress" aria-hidden="true">
        <i style={{ width: `${progress}%` }} />
      </div>

      <div className="tracker-chart">
        <Sparkline
          values={curve}
          width={300}
          height={68}
          color={curveColor}
          ariaLabel={`누적 수익률 ${signedPct(lastReturn)} 추이`}
        />
        <div className="tracker-chart-meta">
          <span>자산 추이</span>
          <strong className={lastReturn > 0 ? "up" : lastReturn < 0 ? "down" : ""}>
            {signedPct(lastReturn)}
          </strong>
        </div>
      </div>

      <div className="tracker-metrics">
        <span>
          승률 <strong>{winRatePct}%</strong>
        </span>
        <span>
          거래 <strong>{tradesCount}회</strong>
        </span>
        <span>
          라운드 <strong>{roundsPlayed ?? history.length}</strong>
        </span>
      </div>

      <div className="tracker-log">
        <span className="tracker-log-title">최근 라운드</span>
        {recent.length === 0 ? (
          <p className="tracker-log-empty">아직 확정된 라운드가 없어요.</p>
        ) : (
          <ul>
            {recent.map((row) => (
              <li key={row.roundId}>
                <span className="tracker-log-action">{ACTION_LABEL[row.action]}</span>
                <span className="tracker-log-day">{row.gameDays.toLocaleString("ko-KR")}일</span>
                <strong className={row.pnlPct > 0 ? "up" : row.pnlPct < 0 ? "down" : ""}>
                  {signedPct(row.pnlPct)}
                </strong>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="tracker-hotkeys" aria-label="키보드 단축키">
        <span>
          <kbd>B</kbd> 매수·매도
        </span>
        <span>
          <kbd>P</kbd> 패스
        </span>
        <span>
          <kbd>K</kbd> 일시정지
        </span>
        <span>
          <kbd>→</kbd> 다음 봉
        </span>
        <span>
          <kbd>Enter</kbd> 다음 라운드
        </span>
      </div>
    </section>
  );
}
