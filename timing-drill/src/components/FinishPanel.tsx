import { useCallback, useRef, useState } from "react";
import type { EquityPoint } from "../analytics";
import {
  displayNickname,
  formatBars,
  formatInteger,
  formatSignedPct,
  lpChipLabel,
  matchGradeLabel,
  t,
  tierLabel,
  tierPreviewMessage,
  useLocale,
} from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { useFinishChoreography } from "../motion/useFinishChoreography";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import type { ShareCardData } from "../shareCard";
import { isDefaultNickname, lpProgressPct, tierClass, tierOf } from "../tier";
import type {
  Bar,
  BenchmarkInfo,
  ChallengeYears,
  RankProfile,
  RecordResponse,
  TierPreview,
  TierUpdate,
} from "../types";
import { FinishResultCard } from "./FinishResultCard";
import { ShareCardModal } from "./ShareCardModal";
import { Sparkline } from "./Sparkline";
import { TierConfetti } from "./TierConfetti";

interface FinishPanelProps {
  years: ChallengeYears;
  record: RecordResponse | null;
  rankProfile: RankProfile | null;
  busy: boolean;
  error: string | null;
  totalReturnPct: number;
  benchmark: BenchmarkInfo;
  cumulativeDays: number;
  tradesCount: number;
  winTradesCount: number;
  equityCurve: EquityPoint[];
  lastRoundBars: Bar[];
  shareData: ShareCardData;
  onRetryRecord: () => void;
  onOpenNicknamePrompt: () => void;
  onLeaderboard: () => void;
  /** 버튼 의도를 감지하면 해당 페이지 청크를 미리 불러온다(톱바와 동일 패턴). */
  onLeaderboardIntent?: () => void;
  onPlayerStats: () => void;
  onPlayerStatsIntent?: () => void;
  onDone: () => void;
}

function signed(value: number): string {
  return formatSignedPct(value);
}

function signedLp(value: number): string {
  return `${value > 0 ? "+" : ""}${value} LP`;
}

function TierUpdateBlock({ update }: { update: TierUpdate }) {
  const progress = lpProgressPct(update.lp_in_tier, update.lp_to_next);
  return (
    <section className="rank-update" aria-label={t("tier.updateAria")}>
      <div className="rank-update-head">
        <span className="rank-update-eyebrow">{t("tier.eyebrow")}</span>
        {update.promoted && <span className="rank-flag promote">{t("tier.promoted")}</span>}
        {update.demoted && <span className="rank-flag demote">{t("tier.demoted")}</span>}
        {update.at_risk && !update.demoted && (
          <span className="rank-flag risk">{t("tier.atRisk")}</span>
        )}
      </div>

      <div className="rank-update-main">
        <div className="rank-update-tiers">
          <span className={`tier-badge ${tierClass(update.tier_before)}`}>
            {tierLabel(update.tier_before)}
          </span>
          <span className="rank-arrow" aria-hidden="true">
            →
          </span>
          <span className={`tier-badge ${tierClass(update.tier_after)}`}>
            {tierLabel(update.tier_after)}
          </span>
        </div>
        <strong className={`rank-lp-delta ${update.lp_delta >= 0 ? "up" : "down"}`}>
          {signedLp(update.lp_delta)}
        </strong>
        <span className="rank-grade">{matchGradeLabel(update.grade)}</span>
      </div>

      <div className="rank-progress">
        <div className="rank-progress-head">
          <span>
            <strong>{formatInteger(update.lp_in_tier)}</strong> LP
          </span>
          <span>
            {update.lp_to_next === null
              ? t("tier.maxTier")
              : t("tier.lpToNext", { lp: formatInteger(update.lp_to_next) })}
          </span>
        </div>
        <div
          className="rank-progress-track"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={t("tier.progressAria", { tier: tierLabel(update.tier_after) })}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>

      {update.lp_chips.length > 0 && (
        <div className="rank-chips">
          {update.lp_chips.map((chip) => (
            <span key={chip}>{lpChipLabel(chip)}</span>
          ))}
        </div>
      )}

      <p className="rank-update-meta">
        {update.tier_rank !== null
          ? t("tier.rankOf", {
              rank: formatInteger(update.tier_rank),
              total: formatInteger(update.total_players),
            })
          : t("tier.firstRank")}
        <span>·</span>
        {t("tier.recordMeta", {
          games: formatInteger(update.games_played),
          wins: formatInteger(update.wins),
        })}
        {update.win_streak >= 2 && (
          <>
            <span>·</span>
            {t("tier.streakMeta", { count: formatInteger(update.win_streak) })}
          </>
        )}
      </p>
    </section>
  );
}

function PendingTierBlock({
  preview,
  onOpenNicknamePrompt,
}: {
  preview: TierPreview;
  onOpenNicknamePrompt: () => void;
}) {
  return (
    <section className="rank-update pending" aria-label={t("tier.pendingAria")}>
      <div className="rank-update-head">
        <span className="rank-update-eyebrow">{t("tier.eyebrow")}</span>
        <span className="rank-flag muted">{t("tier.pending")}</span>
      </div>
      <div className="rank-update-main">
        <div className="rank-update-tiers">
          <span className={`tier-badge ${tierClass(preview.tier_before)}`}>
            {tierLabel(preview.tier_before)}
          </span>
          <span className="rank-arrow" aria-hidden="true">
            →
          </span>
          <span className={`tier-badge ${tierClass(preview.tier_after)}`}>
            {tierLabel(preview.tier_after)}
          </span>
        </div>
        <strong className={`rank-lp-delta ${preview.lp_delta >= 0 ? "up" : "down"}`}>
          {signedLp(preview.lp_delta)}
        </strong>
        <span className="rank-grade">{matchGradeLabel(preview.grade)}</span>
      </div>
      <p className="rank-pending-message">
        {tierPreviewMessage(preview.message, preview.lp_delta)}
      </p>
      <button type="button" className="rank-pending-cta" onClick={onOpenNicknamePrompt}>
        {t("tier.pendingCta")}
      </button>
    </section>
  );
}

function RankProfileBlock({ profile }: { profile: RankProfile }) {
  const progress = lpProgressPct(profile.lp_in_tier, profile.lp_to_next);
  return (
    <section className="rank-update" aria-label={t("tier.myAria")}>
      <div className="rank-update-head">
        <span className="rank-update-eyebrow">{t("tier.eyebrow")}</span>
        <span className={`tier-badge ${tierClass(profile.tier)}`}>{tierLabel(profile.tier)}</span>
        {profile.at_risk && <span className="rank-flag risk">{t("tier.atRisk")}</span>}
      </div>
      <div className="rank-progress">
        <div className="rank-progress-head">
          <span>
            <strong>{formatInteger(profile.lp_in_tier)}</strong> LP
          </span>
          <span>
            {profile.lp_to_next === null
              ? t("tier.maxTier")
              : t("tier.lpToNext", { lp: formatInteger(profile.lp_to_next) })}
          </span>
        </div>
        <div
          className="rank-progress-track"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={t("tier.progressAria", { tier: tierLabel(profile.tier) })}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>
      <p className="rank-update-meta">
        {profile.tier_rank !== null
          ? t("tier.rankOf", {
              rank: formatInteger(profile.tier_rank),
              total: formatInteger(profile.total_players),
            })
          : t("tier.firstRank")}
        <span>·</span>
        {t("tier.recordMeta", {
          games: formatInteger(profile.games_played),
          wins: formatInteger(profile.wins),
        })}
      </p>
    </section>
  );
}

export function FinishPanel({
  years,
  record,
  rankProfile,
  busy,
  error,
  totalReturnPct,
  benchmark,
  cumulativeDays,
  tradesCount,
  winTradesCount,
  equityCurve,
  lastRoundBars,
  shareData,
  onRetryRecord,
  onOpenNicknamePrompt,
  onLeaderboard,
  onLeaderboardIntent,
  onPlayerStats,
  onPlayerStatsIntent,
  onDone,
}: FinishPanelProps) {
  useLocale();
  const [shareOpen, setShareOpen] = useState(false);
  const [chartTab, setChartTab] = useState<"equity" | "round">("equity");
  const [confettiTrigger, setConfettiTrigger] = useState(0);
  const finaleRef = useRef<HTMLElement | null>(null);
  const chartTabsRef = useRef<HTMLDivElement | null>(null);
  const percentileRef = useRef<HTMLSpanElement | null>(null);
  const chartTabsPillRef = useSlidingIndicator(chartTabsRef, "button.active", [chartTab]);
  const onTierSlam = useCallback(() => setConfettiTrigger((value) => value + 1), []);
  const tier = record?.record.tier ?? tierOf(totalReturnPct, benchmark.return_pct, years);
  const tierUpdate = record?.tier_update ?? null;
  const pendingPreview = record?.pending_tier_preview ?? null;
  const isWin = record?.record.is_win ?? totalReturnPct > benchmark.return_pct;
  const alphaPct = record?.record.alpha_pct ?? totalReturnPct - benchmark.return_pct;
  const winRate = tradesCount > 0 ? Math.round((winTradesCount / tradesCount) * 100) : 0;

  const { disposition } = shareData;
  const maxHold = Math.max(disposition.avgWinHold, disposition.avgLossHold, 1);
  const winWidth = (disposition.avgWinHold / maxHold) * 100;
  const lossWidth = (disposition.avgLossHold / maxHold) * 100;
  const mineRace = Math.max(0, Math.min(100, totalReturnPct));
  const benchRace = Math.max(0, Math.min(100, benchmark.return_pct));
  const rank = record?.my_rank?.rank ?? null;
  const totalPlayers = record?.my_rank?.total ?? null;
  const percentile = record?.my_rank?.percentile ?? null;

  useFinishChoreography({
    scopeRef: finaleRef,
    percentileRef,
    isWin,
    percentile,
    mineRace,
    benchRace,
    winWidth,
    lossWidth,
    onTierSlam,
  });

  return (
    <>
      <section
        className={`finish-card ${isWin ? "win" : "lose"}`}
        aria-label={t("finish.aria")}
        ref={finaleRef}
      >
        <TierConfetti tier={tier} isWin={isWin} trigger={confettiTrigger} />
        <div className="finish-main">
          <aside className="finish-chart-pane" aria-label={t("finish.chartPaneAria")}>
            <div
              className="finish-chart-tabs"
              ref={chartTabsRef}
              role="group"
              aria-label={t("finish.chartTabsAria")}
            >
              <span className="sliding-pill" ref={chartTabsPillRef} aria-hidden="true" />
              <button
                type="button"
                className={chartTab === "equity" ? "active" : ""}
                aria-pressed={chartTab === "equity"}
                onClick={() => setChartTab("equity")}
              >
                {t("finish.equityTab")}
              </button>
              <button
                type="button"
                className={chartTab === "round" ? "active" : ""}
                aria-pressed={chartTab === "round"}
                onClick={() => setChartTab("round")}
              >
                {t("finish.roundTab")}
              </button>
            </div>
            <div className="finish-chart-stage">
              {chartTab === "equity" ? (
                <Sparkline
                  key="equity"
                  values={equityCurve.map((point) => point.returnPct)}
                  width={520}
                  height={210}
                  color={isWin ? "var(--up)" : "var(--down)"}
                  animateMode="sweep"
                  ariaLabel={t("finish.equityAria")}
                />
              ) : (
                <Sparkline
                  key="round"
                  values={lastRoundBars.map((bar) => bar.close)}
                  width={520}
                  height={210}
                  color="var(--primary)"
                  animateMode="sweep"
                  ariaLabel={t("finish.roundAria")}
                />
              )}
            </div>
            <div className="finish-chart-caption">
              <span>
                {chartTab === "equity" ? t("finish.equityCaption") : t("finish.roundCaption")}
              </span>
              <strong>
                {chartTab === "equity"
                  ? signed(totalReturnPct)
                  : formatBars(lastRoundBars.length)}
              </strong>
            </div>
          </aside>
          <div className="finish-info-pane">
            <FinishResultCard
              years={years}
              tier={tier}
              isWin={isWin}
              totalReturnPct={totalReturnPct}
              benchmarkReturnPct={benchmark.return_pct}
              benchmarkName={benchmark.name}
              alphaPct={alphaPct}
              cumulativeDays={cumulativeDays}
              roundsPlayed={record?.record.rounds_played ?? shareData.roundsPlayed ?? null}
              tradesCount={tradesCount}
              winRatePct={winRate}
              disposition={disposition}
              rank={rank}
              totalPlayers={totalPlayers}
              percentile={percentile}
              percentileRef={percentileRef}
            />

            {tierUpdate ? (
              <TierUpdateBlock update={tierUpdate} />
            ) : pendingPreview ? (
              <PendingTierBlock
                preview={pendingPreview}
                onOpenNicknamePrompt={onOpenNicknamePrompt}
              />
            ) : rankProfile?.registered ? (
              <RankProfileBlock profile={rankProfile} />
            ) : null}

            {error && (
              <div className="finish-error" role="alert">
                <span>{error}</span>
                <button type="button" className="text-button" onClick={onRetryRecord}>
                  {t("finish.retryRecord")}
                </button>
              </div>
            )}

            {!error && record && !pendingPreview && (
              <div className="finish-nickname-link">
                <span>
                  {t("finish.nickname")} <strong>{displayNickname(record.record.nickname)}</strong>
                </span>
                <button type="button" className="text-button" onClick={onOpenNicknamePrompt}>
                  {isDefaultNickname(record.record.nickname)
                    ? t("finish.registerNickname")
                    : t("finish.changeNickname")}
                </button>
              </div>
            )}

            {!record && !busy && !error && (
              <p className="finish-rank">{t("finish.recording")}</p>
            )}

            <div className="finish-actions">
              <button
                type="button"
                className="action-button secondary"
                onPointerDown={(event) => {
                  spawnButtonRipple(event.currentTarget, event.clientX, event.clientY);
                  onLeaderboardIntent?.();
                }}
                onMouseEnter={onLeaderboardIntent}
                onFocus={onLeaderboardIntent}
                onClick={onLeaderboard}
              >
                {t("finish.leaderboard")}
              </button>
              <button
                type="button"
                className="action-button secondary"
                onPointerDown={(event) => {
                  spawnButtonRipple(event.currentTarget, event.clientX, event.clientY);
                  onPlayerStatsIntent?.();
                }}
                onMouseEnter={onPlayerStatsIntent}
                onFocus={onPlayerStatsIntent}
                onClick={onPlayerStats}
              >
                {t("finish.myStats")}
              </button>
              <button
                type="button"
                className="action-button secondary"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={() => setShareOpen(true)}
              >
                {t("finish.share")}
              </button>
              <button
                type="button"
                className="action-button primary"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={onDone}
              >
                {t("finish.done")}
              </button>
            </div>
          </div>
        </div>
      </section>
      <ShareCardModal open={shareOpen} data={shareData} onClose={() => setShareOpen(false)} />
    </>
  );
}
