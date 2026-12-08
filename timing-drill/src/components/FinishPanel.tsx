import { useCallback, useRef, useState } from "react";
import type { EquityPoint } from "../analytics";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { useFinishChoreography } from "../motion/useFinishChoreography";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import type { ShareCardData } from "../shareCard";
import { tierOf } from "../tier";
import type { Bar, BenchmarkInfo, ChallengeYears, RecordResponse } from "../types";
import { FinishResultCard } from "./FinishResultCard";
import { ShareCardModal } from "./ShareCardModal";
import { Sparkline } from "./Sparkline";
import { TierConfetti } from "./TierConfetti";

interface FinishPanelProps {
  years: ChallengeYears;
  nickname: string;
  record: RecordResponse | null;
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
  onLeaderboard: () => void;
  onPlayerStats: () => void;
  onRestart: () => void;
}

function signed(value: number, suffix = "%"): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

export function FinishPanel({
  years,
  nickname,
  record,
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
  const isWin = record?.record.is_win ?? totalReturnPct > benchmark.return_pct;
  const alphaPct = record?.record.alpha_pct ?? totalReturnPct - benchmark.return_pct;
  const winRate = tradesCount > 0 ? Math.round((winTradesCount / tradesCount) * 100) : 0;
  const savedName = record?.record.nickname;
  const changed = savedName !== undefined && name.trim() !== savedName;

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
