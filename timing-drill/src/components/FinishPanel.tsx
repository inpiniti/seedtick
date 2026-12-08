import { useCallback, useEffect, useRef, useState } from "react";
import type { EquityPoint } from "../analytics";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { useFinishChoreography } from "../motion/useFinishChoreography";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import type { ShareCardData } from "../shareCard";
import { lpProgressPct, tierClass, tierOf } from "../tier";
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
  nickname: string;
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
  onSaveNickname: (name: string) => void;
  onRetryRecord: () => void;
  onOpenNicknamePrompt: () => void;
  onLeaderboard: () => void;
  onPlayerStats: () => void;
  onRestart: () => void;
}

function signed(value: number, suffix = "%"): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

function signedLp(value: number): string {
  return `${value > 0 ? "+" : ""}${value} LP`;
}

function TierUpdateBlock({ update }: { update: TierUpdate }) {
  const progress = lpProgressPct(update.lp_in_tier, update.lp_to_next);
  return (
    <section className="rank-update" aria-label="누적 티어 변동">
      <div className="rank-update-head">
        <span className="rank-update-eyebrow">누적 티어</span>
        {update.promoted && <span className="rank-flag promote">승급</span>}
        {update.demoted && <span className="rank-flag demote">강등</span>}
        {update.at_risk && !update.demoted && <span className="rank-flag risk">강등 위기</span>}
      </div>

      <div className="rank-update-main">
        <div className="rank-update-tiers">
          <span className={`tier-badge ${tierClass(update.tier_before)}`}>{update.tier_before}</span>
          <span className="rank-arrow" aria-hidden="true">
            →
          </span>
          <span className={`tier-badge ${tierClass(update.tier_after)}`}>{update.tier_after}</span>
        </div>
        <strong className={`rank-lp-delta ${update.lp_delta >= 0 ? "up" : "down"}`}>
          {signedLp(update.lp_delta)}
        </strong>
        <span className="rank-grade">{update.grade}</span>
      </div>

      <div className="rank-progress">
        <div className="rank-progress-head">
          <span>
            <strong>{update.lp_in_tier}</strong> LP
          </span>
          <span>
            {update.lp_to_next === null
              ? "최고 티어"
              : `다음 티어까지 ${update.lp_to_next} LP`}
          </span>
        </div>
        <div
          className="rank-progress-track"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${update.tier_after} 진행률`}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>

      {update.lp_chips.length > 0 && (
        <div className="rank-chips">
          {update.lp_chips.map((chip) => (
            <span key={chip}>{chip}</span>
          ))}
        </div>
      )}

      <p className="rank-update-meta">
        {update.tier_rank !== null
          ? `${update.total_players.toLocaleString("ko-KR")}명 중 ${update.tier_rank}위`
          : "첫 랭크"}
        <span>·</span>
        {update.games_played}판 {update.wins}승
        {update.win_streak >= 2 && (
          <>
            <span>·</span>
            {update.win_streak}연승 중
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
    <section className="rank-update pending" aria-label="보류된 누적 티어">
      <div className="rank-update-head">
        <span className="rank-update-eyebrow">누적 티어</span>
        <span className="rank-flag muted">보류</span>
      </div>
      <div className="rank-update-main">
        <div className="rank-update-tiers">
          <span className={`tier-badge ${tierClass(preview.tier_before)}`}>{preview.tier_before}</span>
          <span className="rank-arrow" aria-hidden="true">
            →
          </span>
          <span className={`tier-badge ${tierClass(preview.tier_after)}`}>{preview.tier_after}</span>
        </div>
        <strong className={`rank-lp-delta ${preview.lp_delta >= 0 ? "up" : "down"}`}>
          {signedLp(preview.lp_delta)}
        </strong>
        <span className="rank-grade">{preview.grade}</span>
      </div>
      <p className="rank-pending-message">{preview.message}</p>
      <button type="button" className="rank-pending-cta" onClick={onOpenNicknamePrompt}>
        닉네임 등록하고 티어 쌓기
      </button>
    </section>
  );
}

function RankProfileBlock({ profile }: { profile: RankProfile }) {
  const progress = lpProgressPct(profile.lp_in_tier, profile.lp_to_next);
  return (
    <section className="rank-update" aria-label="내 누적 티어">
      <div className="rank-update-head">
        <span className="rank-update-eyebrow">누적 티어</span>
        <span className={`tier-badge ${tierClass(profile.tier)}`}>{profile.tier}</span>
        {profile.at_risk && <span className="rank-flag risk">강등 위기</span>}
      </div>
      <div className="rank-progress">
        <div className="rank-progress-head">
          <span>
            <strong>{profile.lp_in_tier}</strong> LP
          </span>
          <span>
            {profile.lp_to_next === null ? "최고 티어" : `다음 티어까지 ${profile.lp_to_next} LP`}
          </span>
        </div>
        <div
          className="rank-progress-track"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${profile.tier} 진행률`}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>
      <p className="rank-update-meta">
        {profile.tier_rank !== null
          ? `${profile.total_players.toLocaleString("ko-KR")}명 중 ${profile.tier_rank}위`
          : "첫 랭크"}
        <span>·</span>
        {profile.games_played}판 {profile.wins}승
      </p>
    </section>
  );
}

export function FinishPanel({
  years,
  nickname,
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
  onSaveNickname,
  onRetryRecord,
  onOpenNicknamePrompt,
  onLeaderboard,
  onPlayerStats,
  onRestart,
}: FinishPanelProps) {
  const [name, setName] = useState(nickname);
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
  const savedName = record?.record.nickname;
  const changed = savedName !== undefined && name.trim() !== savedName;

  // 모달에서 닉네임을 등록하면 결과 화면의 입력값도 같은 이름으로 맞춘다.
  useEffect(() => {
    if (savedName !== undefined) setName(savedName);
  }, [savedName]);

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
        aria-label="완주 결과"
        ref={finaleRef}
      >
        <TierConfetti tier={tier} isWin={isWin} trigger={confettiTrigger} />
        <div className="finish-main">
          <aside className="finish-chart-pane" aria-label="완주 차트">
            <div className="finish-chart-tabs" ref={chartTabsRef} role="group" aria-label="차트 보기">
              <span className="sliding-pill" ref={chartTabsPillRef} aria-hidden="true" />
              <button
                type="button"
                className={chartTab === "equity" ? "active" : ""}
                aria-pressed={chartTab === "equity"}
                onClick={() => setChartTab("equity")}
              >
                전체 자산 곡선
              </button>
              <button
                type="button"
                className={chartTab === "round" ? "active" : ""}
                aria-pressed={chartTab === "round"}
                onClick={() => setChartTab("round")}
              >
                마지막 라운드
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
                  ariaLabel="전체 자산 수익률 곡선"
                />
              ) : (
                <Sparkline
                  key="round"
                  values={lastRoundBars.map((bar) => bar.close)}
                  width={520}
                  height={210}
                  color="var(--primary)"
                  animateMode="sweep"
                  ariaLabel="마지막 라운드 종가 흐름"
                />
              )}
            </div>
            <div className="finish-chart-caption">
              <span>{chartTab === "equity" ? "누적 자산 수익률" : "마지막 라운드 종가"}</span>
              <strong>{chartTab === "equity" ? signed(totalReturnPct) : `${lastRoundBars.length}봉`}</strong>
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

        {error ? (
          <div className="finish-error" role="alert">
            <span>{error}</span>
            <button type="button" className="text-button" onClick={onRetryRecord}>
              다시 기록하기
            </button>
          </div>
        ) : (
          <div className="nickname-row">
            <label htmlFor="finish-nickname">닉네임</label>
            <input
              id="finish-nickname"
              type="text"
              maxLength={12}
              value={name}
              placeholder="비우면 아무개로 기록돼요"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && changed && !busy) onSaveNickname(name);
              }}
            />
            <button
              type="button"
              className="action-button secondary"
              disabled={busy || !changed}
              onClick={() => onSaveNickname(name)}
            >
              {busy ? "저장 중…" : "이름 저장하기"}
            </button>
          </div>
        )}

        {!record && !busy && !error && <p className="finish-rank">기록을 남기고 있어요…</p>}

        <div className="finish-actions">
          <button
            type="button"
            className="action-button secondary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onLeaderboard}
          >
            순위표 보기
          </button>
          <button
            type="button"
            className="action-button secondary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onPlayerStats}
          >
            내 누적 통계
          </button>
          <button
            type="button"
            className="action-button secondary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={() => setShareOpen(true)}
          >
            결과 공유하기
          </button>
          <button
            type="button"
            className="action-button primary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onRestart}
          >
            새 게임 시작하기
          </button>
        </div>
          </div>
        </div>
      </section>
      <ShareCardModal open={shareOpen} data={shareData} onClose={() => setShareOpen(false)} />
    </>
  );
}
