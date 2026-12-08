import { useRef, type CSSProperties } from "react";
import { MODE_BEAT_MS } from "../hooks/useDrillSession";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import { targetDays, tierClass } from "../tier";
import type { BenchmarkInfo, ChallengeYears, GameSession, RankProfile, TimingMode } from "../types";
import { LobbyChartPreview } from "./LobbyChartPreview";

export const MODES: { value: TimingMode; label: string; caption: string }[] = [
  { value: "1s", label: "1초", caption: "1초마다 새 일봉이 열려요" },
  { value: "3s", label: "3초", caption: "3초마다 새 일봉이 열려요" },
  { value: "5s", label: "5초", caption: "5초마다 새 일봉이 열려요" },
  { value: "manual", label: "수동", caption: "버튼을 누를 때마다 진행해요" },
];

const CHALLENGES: { value: ChallengeYears; label: string; caption: string }[] = [
  { value: 1, label: "1년", caption: "250거래일 · 스피드전" },
  { value: 3, label: "3년", caption: "750거래일 · 밸런스" },
  { value: 5, label: "5년", caption: "1,250거래일 · 챌린지" },
  { value: 10, label: "10년", caption: "2,500거래일 · 마라톤" },
];

interface LobbyViewProps {
  selectedYears: ChallengeYears;
  onSelectYears: (years: ChallengeYears) => void;
  selectedMode: TimingMode;
  onSelectMode: (mode: TimingMode) => void;
  benchmark: BenchmarkInfo;
  inProgress: boolean;
  gameOver: boolean;
  gameSession: GameSession | null;
  cumulativeDays: number;
  totalTargetDays: number;
  rankProfile: RankProfile | null;
  onOpenRankProfile: () => void;
  onResume: () => void;
  onStartNew: () => void;
}

function signedPct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

export function LobbyView({
  selectedYears,
  onSelectYears,
  selectedMode,
  onSelectMode,
  benchmark,
  inProgress,
  gameOver,
  gameSession,
  cumulativeDays,
  totalTargetDays,
  rankProfile,
  onOpenRankProfile,
  onResume,
  onStartNew,
}: LobbyViewProps) {
  const lobbyRef = useRef<HTMLElement | null>(null);
  const yearsSelectRef = useRef<HTMLDivElement | null>(null);
  const modeSelectRef = useRef<HTMLDivElement | null>(null);
  const yearsPillRef = useSlidingIndicator(yearsSelectRef, ".year-option.selected", [selectedYears]);
  const modePillRef = useSlidingIndicator(modeSelectRef, ".mode-option.selected", [selectedMode]);

  useGSAP(
    () => {
      if (!lobbyRef.current || prefersReducedMotion()) return;
      gsap.fromTo(
        lobbyRef.current.querySelectorAll(".lobby-anim"),
        { y: 20, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.56, stagger: 0.05, ease: "expo.out", clearProps: "transform,opacity" },
      );
    },
    { scope: lobbyRef },
  );

  useGSAP(
    () => {
      if (!lobbyRef.current || prefersReducedMotion()) return;
      gsap.fromTo(
        lobbyRef.current.querySelectorAll(".year-option.selected strong, .mode-option.selected strong"),
        { scale: 0.9 },
        { scale: 1, duration: 0.24, ease: "back.out(2.2)", stagger: 0.02, clearProps: "transform" },
      );
    },
    { scope: lobbyRef, dependencies: [selectedYears, selectedMode], revertOnUpdate: true },
  );

  const selectedModeObj = MODES.find((item) => item.value === selectedMode) ?? MODES[0];
  const dynamicCtaLabel = gameOver
    ? `${selectedYears}년 · ${selectedModeObj.label} 새 챌린지 시작하기`
    : inProgress
      ? "새 챌린지 시작하기 (기록 초기화)"
      : `${selectedYears}년 · ${selectedModeObj.label} 드릴 시작하기`;

  return (
    <section className="start-card" ref={lobbyRef}>
      <div className="lobby-brief">
        <span className="lobby-eyebrow lobby-anim">
          <i aria-hidden="true" />
          전 세계 24개 증시 블라인드 훈련
        </span>
        <div className="lobby-anim title-mask">
          <h2>
            종목도 날짜도 모른 채,
            <br />
            차트만 보고 매매하세요.
          </h2>
        </div>
        <p className="lobby-desc lobby-anim">
          무작위로 뽑힌 과거 일봉 구간에서 매매 타이밍을 훈련해요. 목표 거래일을 채우면{" "}
          {benchmark.symbol} 같은 기간 수익률과 비교해 티어가 결정돼요.
        </p>

        <div className="lobby-anim">
          <LobbyChartPreview
            years={selectedYears}
            benchmarkReturnPct={benchmark.return_pct}
            modeLabel={selectedModeObj.label}
          />
        </div>

        <div className="lobby-shortcuts lobby-anim" aria-label="키보드 단축키">
          <span>
            <kbd translate="no">B</kbd> 매수·매도
          </span>
          <span>
            <kbd translate="no">P</kbd> 패스
          </span>
          <span>
            <kbd translate="no">K</kbd> 일시정지
          </span>
          <span>
            <kbd translate="no">→</kbd> 다음 봉
          </span>
        </div>
      </div>

      <div className="lobby-console lobby-anim">
        <button
          type="button"
          className="lobby-rank-chip"
          onClick={onOpenRankProfile}
          aria-haspopup="dialog"
        >
          <span className="lobby-rank-chip-label">내 티어</span>
          {rankProfile?.registered ? (
            <span className="lobby-rank-chip-main">
              <span className={`tier-badge ${tierClass(rankProfile.tier)}`}>{rankProfile.tier}</span>
              <strong>{rankProfile.nickname ?? "내 닉네임"}</strong>
              <span className="lobby-rank-chip-lp" translate="no">
                {rankProfile.lp_in_tier} LP
              </span>
            </span>
          ) : (
            <span className="lobby-rank-chip-empty">완주 후 닉네임을 등록하면 쌓여요</span>
          )}
          <span className="lobby-rank-chip-more" aria-hidden="true">
            ›
          </span>
        </button>
        <div className="lobby-options">
          <section className="lobby-group lobby-group-period">
            <div className="lobby-group-head">
              <h3>챌린지 기간</h3>
              <span className="lobby-group-note" translate="no">
                목표 {targetDays(selectedYears).toLocaleString("ko-KR")}일 · S&amp;P{" "}
                {signedPct(benchmark.return_pct)}
              </span>
            </div>
            <div
              className="years-select"
              ref={yearsSelectRef}
              role="radiogroup"
              aria-label="챌린지 기간"
            >
              <span className="sliding-pill" ref={yearsPillRef} aria-hidden="true" />
              {CHALLENGES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selectedYears === option.value}
                  className={`year-option ${selectedYears === option.value ? "selected" : ""}`}
                  onClick={() => {
                    onSelectYears(option.value);
                    playSfx("tick");
                  }}
                >
                  <strong>{option.label}</strong>
                  <span>{option.caption}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="lobby-group lobby-group-speed">
            <div className="lobby-group-head">
              <h3>봉 진행 속도</h3>
              <span className="lobby-group-note">
                {selectedModeObj.caption}
                {selectedMode !== "manual" && (
                  <span
                    className="beat-preview"
                    style={{ "--beat-ms": `${MODE_BEAT_MS[selectedMode]}ms` } as CSSProperties}
                    aria-hidden="true"
                  >
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </span>
            </div>
            <div
              className="mode-select"
              ref={modeSelectRef}
              role="radiogroup"
              aria-label="봉 진행 방식"
            >
              <span className="sliding-pill" ref={modePillRef} aria-hidden="true" />
              {MODES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selectedMode === option.value}
                  className={`mode-option ${selectedMode === option.value ? "selected" : ""}`}
                  onClick={() => {
                    onSelectMode(option.value);
                    playSfx("tick");
                  }}
                >
                  <strong>{option.label}</strong>
                </button>
              ))}
            </div>
          </section>
        </div>

        <div className="lobby-cta">
          {inProgress && (
            <button
              type="button"
              className="action-button primary start-button"
              onPointerDown={(event) =>
                spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
              }
              onClick={onResume}
            >
              이어하기 ({gameSession?.challenge_years}년 · {cumulativeDays.toLocaleString("ko-KR")}/
              {totalTargetDays.toLocaleString("ko-KR")}일)
            </button>
          )}
          <button
            type="button"
            className={`action-button ${inProgress ? "secondary" : "primary"} start-button`}
            onPointerDown={(event) =>
              spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
            }
            onClick={onStartNew}
          >
            {dynamicCtaLabel}
          </button>
          <p className="lobby-meta-note">로그인 없음 · 가상 시드 1,000만원 · 실제 주문 없음</p>
        </div>
      </div>
    </section>
  );
}
