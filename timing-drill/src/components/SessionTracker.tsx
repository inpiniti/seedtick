import { useRef } from "react";
import type { EquityPoint } from "../analytics";
import { gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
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
  streak?: number;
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

export function SessionTracker({
  equityCurve,
  history,
  winRatePct,
  tradesCount,
  roundsPlayed,
  cumulativeDays,
  targetDays,
  streak = 0,
}: SessionTrackerProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const lastRoundIdRef = useRef<string | null>(null);
  const progress = targetDays > 0 ? Math.min(100, (cumulativeDays / targetDays) * 100) : 0;
  const recent = [...history].slice(-4).reverse();
  const curve = equityCurve.map((point) => point.returnPct);
  const lastReturn = curve.length > 0 ? curve[curve.length - 1] : 0;
  const curveColor =
    lastReturn > 0 ? "var(--up)" : lastReturn < 0 ? "var(--down)" : "var(--primary)";
  const newestRoundId = recent[0]?.roundId ?? null;
  const hasNewRound = newestRoundId !== null && newestRoundId !== lastRoundIdRef.current;

  useGSAP(
    () => {
      if (!rootRef.current || prefersReducedMotion()) return;
      lastRoundIdRef.current = newestRoundId;
      if (!hasNewRound) return;
      const newest = rootRef.current.querySelector(".tracker-log li");
      if (newest) {
        gsap.fromTo(
          newest,
          { y: -12, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.3, ease: "power3.out", clearProps: "transform,opacity" },
        );
      }
      gsap.fromTo(
        rootRef.current.querySelectorAll(".tracker-metrics strong"),
        { scale: 1.24 },
        { scale: 1, duration: 0.34, stagger: 0.05, ease: "back.out(2)", clearProps: "transform" },
      );
    },
    {
      scope: rootRef,
      dependencies: [newestRoundId, winRatePct, tradesCount, roundsPlayed],
      revertOnUpdate: true,
    },
  );

  return (
    <section className="session-tracker" ref={rootRef} aria-label="진행 기록">
      <div className="tracker-head">
        <span className="tracker-title">이번 챌린지</span>
        {streak >= 2 && (
          <span className={`streak-badge compact ${streak >= 5 ? "hot" : ""}`}>
            {streak}연승
          </span>
        )}
        <span className="tracker-days" translate="no">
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
          animateMode="append"
          ariaLabel={`누적 수익률 ${signedPct(lastReturn)} 추이`}
        />
        <div className="tracker-chart-meta">
          <span>자산 추이</span>
          <strong className={lastReturn > 0 ? "up" : lastReturn < 0 ? "down" : ""} translate="no">
            {signedPct(lastReturn)}
          </strong>
        </div>
      </div>

      <div className="tracker-metrics">
        <span>
          승률 <strong translate="no">{winRatePct}%</strong>
        </span>
        <span>
          거래 <strong translate="no">{tradesCount}회</strong>
        </span>
        <span>
          라운드 <strong translate="no">{roundsPlayed ?? history.length}</strong>
        </span>
      </div>

      <div className="tracker-log">
        <span className="tracker-log-title">최근 라운드</span>
        {recent.length === 0 ? (
          <p className="tracker-log-empty">아직 확정된 라운드가 없어요</p>
        ) : (
          <ul>
            {recent.map((row, index) => (
              <li
                key={row.roundId}
                className={
                  index === 0 && hasNewRound
                    ? `is-new ${row.pnlPct > 0 ? "up" : row.pnlPct < 0 ? "down" : ""}`
                    : ""
                }
              >
                <span className="tracker-log-action">{ACTION_LABEL[row.action]}</span>
                <span className="tracker-log-day" translate="no">
                  {row.gameDays.toLocaleString("ko-KR")}일
                </span>
                <strong
                  className={row.pnlPct > 0 ? "up" : row.pnlPct < 0 ? "down" : ""}
                  translate="no"
                >
                  {signedPct(row.pnlPct)}
                </strong>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="tracker-hotkeys" aria-label="키보드 단축키">
        <span>
          <kbd data-hotkey-hint="buy sell" translate="no">B</kbd> 매수·매도
        </span>
        <span>
          <kbd data-hotkey-hint="pass" translate="no">P</kbd> 패스
        </span>
        <span>
          <kbd data-hotkey-hint="pause" translate="no">K</kbd> 일시정지
        </span>
        <span>
          <kbd data-hotkey-hint="advance" translate="no">→</kbd> 다음 봉
        </span>
        <span>
          <kbd data-hotkey-hint="next" translate="no">Enter</kbd> 다음 라운드
        </span>
      </div>
    </section>
  );
}
