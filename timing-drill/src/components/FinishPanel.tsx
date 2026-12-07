import { useRef, useState } from "react";
import type { EquityPoint } from "../analytics";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import type { ShareCardData } from "../shareCard";
import { tierClass, tierOf } from "../tier";
import type { Bar, BenchmarkInfo, ChallengeYears, RecordResponse } from "../types";
import { ShareCardModal } from "./ShareCardModal";
import { Sparkline } from "./Sparkline";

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
  onRestart,
}: FinishPanelProps) {
  const [name, setName] = useState(nickname);
  const [shareOpen, setShareOpen] = useState(false);
  const [chartTab, setChartTab] = useState<"equity" | "round">("equity");
  const finaleRef = useRef<HTMLElement | null>(null);
  const percentileRef = useRef<HTMLElement | null>(null);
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
  const percentile = record?.my_rank?.percentile ?? null;

  useGSAP(
    () => {
      const card = finaleRef.current;
      if (!card || prefersReducedMotion()) return;
      const timeline = gsap.timeline();
      timeline
        .fromTo(
          card.querySelectorAll(".race-fill.mine"),
          { width: "0%" },
          { width: `${mineRace}%`, duration: 1, ease: "power3.out" },
          0,
        )
        .fromTo(
          card.querySelectorAll(".race-fill.bench"),
          { width: "0%" },
          { width: `${benchRace}%`, duration: 1, ease: "power3.out" },
          0.08,
        )
        .fromTo(
          card.querySelector(".tier-badge.large"),
          { scale: 2.2, opacity: 0, rotation: -14 },
          { scale: 1, opacity: 1, rotation: 0, duration: 0.5, ease: "back.out(2.2)" },
          0.3,
        )
        .fromTo(
          card.querySelectorAll(".tier-spark"),
          { scale: 0, opacity: 1 },
          { scale: 1.5, opacity: 0, duration: 0.65, stagger: 0.045, ease: "power2.out" },
          0.55,
        )
        .fromTo(
          card.querySelectorAll(".hold-fill.win"),
          { width: "0%" },
          { width: `${winWidth}%`, duration: 0.68, ease: "power3.out" },
          0.62,
        )
        .fromTo(
          card.querySelectorAll(".hold-fill.loss"),
          { width: "0%" },
          { width: `${lossWidth}%`, duration: 0.68, ease: "power3.out" },
          0.7,
        );
      if (isWin) {
        timeline.fromTo(
          card.querySelector(".alpha-flash"),
          { opacity: 0, scaleX: 0.6 },
          { opacity: 1, scaleX: 1, duration: 0.24, yoyo: true, repeat: 1 },
          0.85,
        );
      }
      if (percentile !== null && percentileRef.current) {
        const proxy = { value: 100 };
        timeline.to(
          proxy,
          {
            value: percentile,
            duration: 0.9,
            ease: "power2.out",
            onUpdate: () => {
              if (percentileRef.current) {
                percentileRef.current.textContent = String(Math.round(proxy.value));
              }
            },
          },
          0.4,
        );
      }
    },
    { scope: finaleRef, dependencies: [tier, isWin, percentile, winWidth, lossWidth], revertOnUpdate: true },
  );

  return (
    <>
      <section
        className={`finish-card ${isWin ? "win" : "lose"}`}
        aria-label="완주 결과"
        ref={finaleRef}
      >
        <div className="finish-main">
          <aside className="finish-chart-pane" aria-label="완주 차트">
            <div className="finish-chart-tabs" role="group" aria-label="차트 보기">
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
                  values={equityCurve.map((point) => point.returnPct)}
                  width={520}
                  height={210}
                  color={isWin ? "#ff6b7d" : "#00d28a"}
                  ariaLabel="전체 자산 수익률 곡선"
                />
              ) : (
                <Sparkline
                  values={lastRoundBars.map((bar) => bar.close)}
                  width={520}
                  height={210}
                  color="#4d8dff"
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
        <div className="finish-head">
          <span className="game-over-label">{years}년 완주 결과</span>
        </div>
        <div className="finish-verdict-row">
          <strong className={`game-over-verdict ${isWin ? "up" : "down"}`}>
            {isWin ? "승리" : "패배"}
          </strong>
          <strong className={`tier-badge large ${tierClass(tier)}`}>{tier}</strong>
        </div>
        <p className="game-over-compare">
          내 누적 수익률 <strong>{signed(totalReturnPct)}</strong> vs S&P 500 {years}년{" "}
          <strong>{signed(benchmark.return_pct)}</strong>
        </p>
        <p className="game-over-note">
          {benchmark.name} 기준 · 누적 {cumulativeDays.toLocaleString("ko-KR")}일 · 초과 수익{" "}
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
            <strong>{signed(benchmark.return_pct)}</strong>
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
            매수 승률 <strong>{winRate}%</strong>
          </span>
          <span>
            플레이 라운드 <strong>{record?.record.rounds_played ?? shareData.roundsPlayed ?? "—"}</strong>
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

        {record?.my_rank && (
          <p className="finish-rank">
            {record.my_rank.percentile <= 10 ? "🏆 " : ""}내 순위{" "}
            <strong>{record.my_rank.rank}위</strong> / {record.my_rank.total.toLocaleString("ko-KR")}명{" "}
            <span>
              (상위 <span ref={percentileRef}>{record.my_rank.percentile}</span>%)
            </span>
          </p>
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
