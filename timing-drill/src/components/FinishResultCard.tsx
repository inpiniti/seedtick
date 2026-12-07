import type { RefObject } from "react";
import type { DispositionInsight } from "../analytics";
import { tierClass } from "../tier";
import type { ChallengeYears, Tier } from "../types";

interface FinishResultCardProps {
  years: ChallengeYears;
  tier: Tier;
  isWin: boolean;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  benchmarkName: string;
  alphaPct: number;
  cumulativeDays: number;
  roundsPlayed: number | null;
  tradesCount: number;
  winRatePct: number;
  disposition: DispositionInsight;
  rank: number | null;
  totalPlayers: number | null;
  percentile: number | null;
  /** 앱 결과 화면의 상위 % 카운트업 애니메이션이 쓰는 ref. */
  percentileRef?: RefObject<HTMLSpanElement | null>;
  /** 공유 화면에서는 "{닉네임}님의 1년 완주 결과 · 1초"처럼 라벨을 바꿔 쓴다. */
  heading?: string;
}

function signed(value: number, suffix = "%"): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

/**
 * 앱 완주 결과(1번)와 공유 결과 페이지(3번)가 완전히 같은 마크업·다크 테마를 쓰도록
 * FinishPanel에서 순수 결과 표시 영역만 분리한 컴포넌트.
 */
export function FinishResultCard({
  years,
  tier,
  isWin,
  totalReturnPct,
  benchmarkReturnPct,
  benchmarkName,
  alphaPct,
  cumulativeDays,
  roundsPlayed,
  tradesCount,
  winRatePct,
  disposition,
  rank,
  totalPlayers,
  percentile,
  percentileRef,
  heading,
}: FinishResultCardProps) {
  const maxHold = Math.max(disposition.avgWinHold, disposition.avgLossHold, 1);
  const winWidth = (disposition.avgWinHold / maxHold) * 100;
  const lossWidth = (disposition.avgLossHold / maxHold) * 100;
  const mineRace = Math.max(0, Math.min(100, totalReturnPct));
  const benchRace = Math.max(0, Math.min(100, benchmarkReturnPct));
  const showRank = rank !== null || percentile !== null;

  return (
    <>
      <div className="finish-head">
        <span className="game-over-label">{heading ?? `${years}년 완주 결과`}</span>
      </div>
      <div className="finish-verdict-row">
        <strong className={`game-over-verdict ${isWin ? "up" : "down"}`}>
          {isWin ? "승리" : "패배"}
        </strong>
        <strong className={`tier-badge large ${tierClass(tier)}`}>{tier}</strong>
      </div>
      <p className="game-over-compare">
        내 누적 수익률 <strong>{signed(totalReturnPct)}</strong> vs S&amp;P 500 {years}년{" "}
        <strong>{signed(benchmarkReturnPct)}</strong>
      </p>
      <p className="game-over-note">
        {benchmarkName} 기준 · 누적 {cumulativeDays.toLocaleString("ko-KR")}일 · 초과 수익{" "}
        <strong>{signed(alphaPct)}</strong>
      </p>

      <div className="finale-race" aria-label="나와 S&P 500 수익률 비교">
        <div className="race-row">
          <span className="race-name">나</span>
          <div className="race-track">
            <i className="race-fill mine" style={{ width: `${mineRace}%` }} />
          </div>
          <strong>{signed(totalReturnPct)}</strong>
        </div>
        <div className="race-row">
          <span className="race-name">S&amp;P 500</span>
          <div className="race-track">
            <i className="race-fill bench" style={{ width: `${benchRace}%` }} />
          </div>
          <strong>{signed(benchmarkReturnPct)}</strong>
        </div>
        {isWin && <div className="alpha-flash">ALPHA BREAKTHROUGH</div>}
        <div className="tier-sparks" aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => (
            <i key={index} className="tier-spark" />
          ))}
        </div>
      </div>

      <div className="finish-stats">
        <span>
          총 거래 <strong>{tradesCount}회</strong>
        </span>
        <span>
          매수 승률 <strong>{winRatePct}%</strong>
        </span>
        <span>
          플레이 라운드 <strong>{roundsPlayed ?? "—"}</strong>
        </span>
      </div>

      <div className="disposition">
        <div className="disposition-head">
          <span className="disposition-title">매매 성향</span>
          <span className="disposition-tag">{disposition.tag}</span>
        </div>
        <div className="hold-rows">
          <div className="hold-row">
            <span>익절 평균 보유</span>
            <div className="hold-track">
              <div className="hold-fill win" style={{ width: `${winWidth}%` }} />
            </div>
            <strong>{Math.round(disposition.avgWinHold)}일</strong>
          </div>
          <div className="hold-row">
            <span>손절 평균 보유</span>
            <div className="hold-track">
              <div className="hold-fill loss" style={{ width: `${lossWidth}%` }} />
            </div>
            <strong>{Math.round(disposition.avgLossHold)}일</strong>
          </div>
        </div>
        <p className="disposition-note">{disposition.message}</p>
      </div>

      {showRank && (
        <p className="finish-rank">
          {percentile !== null && percentile <= 10 ? "🏆 " : ""}내 순위{" "}
          <strong>{rank !== null ? `${rank}위` : "—"}</strong>
          {totalPlayers !== null ? ` / ${totalPlayers.toLocaleString("ko-KR")}명 ` : " "}
          <span>
            (상위 <span ref={percentileRef}>{percentile ?? "—"}</span>%)
          </span>
        </p>
      )}
    </>
  );
}
