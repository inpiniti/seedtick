import { useRef, type CSSProperties } from "react";
import { MODE_BEAT_MS } from "../hooks/useDrillSession";
import {
  displayNickname,
  formatInteger,
  formatSignedPct,
  formatYears,
  t,
  tierLabel,
  useLocale,
} from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import { targetDays, tierClass } from "../tier";
import type { BenchmarkInfo, ChallengeYears, GameSession, RankProfile, TimingMode } from "../types";
import { LobbyChartPreview } from "./LobbyChartPreview";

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
  useLocale();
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

  const MODES: { value: TimingMode; label: string; caption: string }[] = [
    { value: "1s", label: t("lobby.mode1"), caption: t("lobby.mode1Caption") },
    { value: "3s", label: t("lobby.mode3"), caption: t("lobby.mode3Caption") },
    { value: "5s", label: t("lobby.mode5"), caption: t("lobby.mode5Caption") },
    { value: "manual", label: t("lobby.modeManual"), caption: t("lobby.modeManualCaption") },
  ];

  const CHALLENGES: { value: ChallengeYears; label: string; caption: string }[] = [
    { value: 1, label: t("lobby.years1"), caption: t("lobby.years1Caption") },
    { value: 3, label: t("lobby.years3"), caption: t("lobby.years3Caption") },
    { value: 5, label: t("lobby.years5"), caption: t("lobby.years5Caption") },
    { value: 10, label: t("lobby.years10"), caption: t("lobby.years10Caption") },
  ];

  const selectedModeObj = MODES.find((item) => item.value === selectedMode) ?? MODES[0];
  const dynamicCtaLabel = gameOver
    ? t("lobby.startGameOver", { years: formatYears(selectedYears), mode: selectedModeObj.label })
    : inProgress
      ? t("lobby.startNew")
      : t("lobby.start", { years: formatYears(selectedYears), mode: selectedModeObj.label });

  return (
    <section className="start-card" ref={lobbyRef}>
      <div className="lobby-brief">
        <span className="lobby-eyebrow lobby-anim">
          <i aria-hidden="true" />
          {t("lobby.eyebrow")}
        </span>
        <div className="lobby-anim title-mask">
          <h2>
            {t("lobby.headline1")}
            <br />
            {t("lobby.headline2")}
          </h2>
        </div>
        <p className="lobby-desc lobby-anim">
          {t("lobby.desc", { symbol: benchmark.symbol })}
        </p>

        <div className="lobby-anim">
          <LobbyChartPreview
            years={selectedYears}
            benchmarkReturnPct={benchmark.return_pct}
            modeLabel={selectedModeObj.label}
          />
        </div>

        <div className="lobby-shortcuts lobby-anim" aria-label={t("lobby.shortcutsAria")}>
          <span>
            <kbd translate="no">B</kbd> {t("lobby.buySell")}
          </span>
          <span>
            <kbd translate="no">P</kbd> {t("lobby.pass")}
          </span>
          <span>
            <kbd translate="no">K</kbd> {t("lobby.pause")}
          </span>
          <span>
            <kbd translate="no">→</kbd> {t("lobby.nextBar")}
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
          <span className="lobby-rank-chip-label">{t("tier.chipLabel")}</span>
          {rankProfile?.registered ? (
            <span className="lobby-rank-chip-main">
              <span className={`tier-badge ${tierClass(rankProfile.tier)}`}>
                {tierLabel(rankProfile.tier)}
              </span>
              <strong>{displayNickname(rankProfile.nickname ?? "")}</strong>
              <span className="lobby-rank-chip-lp" translate="no">
                {formatInteger(rankProfile.lp_in_tier)} LP
              </span>
            </span>
          ) : (
            <span className="lobby-rank-chip-empty">{t("tier.chipEmpty")}</span>
          )}
          <span className="lobby-rank-chip-more" aria-hidden="true">
            ›
          </span>
        </button>
        <div className="lobby-options">
          <section className="lobby-group lobby-group-period">
            <div className="lobby-group-head">
              <h3>{t("lobby.periodTitle")}</h3>
              <span className="lobby-group-note" translate="no">
                {t("lobby.periodNote", {
                  days: formatInteger(targetDays(selectedYears)),
                  pct: formatSignedPct(benchmark.return_pct),
                })}
              </span>
            </div>
            <div
              className="years-select"
              ref={yearsSelectRef}
              role="radiogroup"
              aria-label={t("lobby.periodAria")}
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
              <h3>{t("lobby.speedTitle")}</h3>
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
              aria-label={t("lobby.speedAria")}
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
              {t("lobby.resume", {
                years: formatYears(gameSession?.challenge_years ?? selectedYears),
                days: formatInteger(cumulativeDays),
                target: formatInteger(totalTargetDays),
              })}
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
          <p className="lobby-meta-note">{t("lobby.meta")}</p>
        </div>
      </div>
    </section>
  );
}
