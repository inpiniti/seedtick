import type { RefObject } from "react";
import type { DispositionInsight } from "../analytics";
import {
  benchmarkDisplayName,
  dispositionTagLabel,
  dispositionText,
  formatDays,
  formatInteger,
  formatRank,
  formatSignedPct,
  formatYearCount,
  formatYears,
  t,
  tierLabel,
  useLocale,
} from "../i18n";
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

function signed(value: number): string {
  return formatSignedPct(value);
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
  useLocale();
  const maxHold = Math.max(disposition.avgWinHold, disposition.avgLossHold, 1);
  const winWidth = (disposition.avgWinHold / maxHold) * 100;
  const lossWidth = (disposition.avgLossHold / maxHold) * 100;
  const mineRace = Math.max(0, Math.min(100, totalReturnPct));
  const benchRace = Math.max(0, Math.min(100, benchmarkReturnPct));
  const mineTone = totalReturnPct > 0 ? "up" : totalReturnPct < 0 ? "down" : "neutral";
  const showRank = rank !== null || percentile !== null;

  return (
    <>
      <div className="finish-head">
        <span className="game-over-label">
          {heading ?? t("result.heading", { years: formatYears(years) })}
        </span>
      </div>
      <div className="finish-verdict-row">
        <strong className={`game-over-verdict ${isWin ? "up" : "down"}`}>
          {isWin ? t("result.win") : t("result.loss")}
        </strong>
        <strong className={`tier-badge large ${tierClass(tier)}`}>{tierLabel(tier)}</strong>
      </div>
      <p className="game-over-compare">
        {t("result.compare", {
          mine: signed(totalReturnPct),
          bench: signed(benchmarkReturnPct),
          years: formatYearCount(years),
        })}
      </p>
      <p className="game-over-note">
        {t("result.note", {
          name: benchmarkDisplayName(benchmarkName),
          days: formatDays(cumulativeDays),
          alpha: signed(alphaPct),
        })}
      </p>

      <div className="finale-race" aria-label={t("result.raceAria")}>
        <div className="race-row">
          <span className="race-name">{t("result.me")}</span>
          <div className="race-track">
            <i className={`race-fill mine ${mineTone}`} style={{ width: `${mineRace}%` }} />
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
        {isWin && <div className="alpha-flash">{t("result.alphaFlash")}</div>}
        <div className="tier-sparks" aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => (
            <i key={index} className="tier-spark" />
          ))}
        </div>
      </div>

      <div className="finish-stats">
        <span>
          {t("result.statsTrades")}{" "}
          <strong>{t("result.tradesValue", { count: formatInteger(tradesCount) })}</strong>
        </span>
        <span>
          {t("result.statsWinRate")} <strong>{winRatePct}%</strong>
        </span>
        <span>
          {t("result.statsRounds")} <strong>{roundsPlayed ?? "—"}</strong>
        </span>
      </div>

      <div className="disposition">
        <div className="disposition-head">
          <span className="disposition-title">{t("result.disposition")}</span>
          <span className="disposition-tag">{dispositionTagLabel(disposition.tag)}</span>
        </div>
        <div className="hold-rows">
          <div className="hold-row">
            <span>{t("result.avgWinHold")}</span>
            <div className="hold-track">
              <div className="hold-fill win" style={{ width: `${winWidth}%` }} />
            </div>
            <strong>{t("result.days", { count: formatInteger(Math.round(disposition.avgWinHold)) })}</strong>
          </div>
          <div className="hold-row">
            <span>{t("result.avgLossHold")}</span>
            <div className="hold-track">
              <div className="hold-fill loss" style={{ width: `${lossWidth}%` }} />
            </div>
            <strong>{t("result.days", { count: formatInteger(Math.round(disposition.avgLossHold)) })}</strong>
          </div>
        </div>
        <p className="disposition-note">
          {dispositionText(disposition.tag, disposition.avgLossHold, disposition.message)}
        </p>
      </div>

      {showRank && (
        <p className="finish-rank">
          {percentile !== null && percentile <= 10 ? "🏆 " : ""}
          {t("result.rank")} <strong>{rank !== null ? formatRank(rank) : "—"}</strong>
          {totalPlayers !== null
            ? ` ${t("result.ofPlayers", { count: formatInteger(totalPlayers) })} `
            : " "}
          <span>
            {t("result.topPrefix")}
            <span ref={percentileRef}>{percentile ?? "—"}</span>%)
          </span>
        </p>
      )}
    </>
  );
}
