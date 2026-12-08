import { useCallback, useEffect, useRef, useState } from "react";
import { ArenaWorkspace } from "./components/ArenaWorkspace";
import { FeedbackModal } from "./components/FeedbackModal";
import { FinishPanel } from "./components/FinishPanel";
import { KineticCutin } from "./components/KineticCutin";
import { LeaderboardPage } from "./components/LeaderboardPage";
import { LobbyView } from "./components/LobbyView";
import { MatchmakingShutter } from "./components/MatchmakingShutter";
import { NicknamePromptModal } from "./components/NicknamePromptModal";
import { PlayerStatsPage } from "./components/PlayerStatsPage";
import { RankProfileModal } from "./components/RankProfileModal";
import { ReplayPage } from "./components/ReplayPage";
import { TopBar } from "./components/TopBar";
import { t, useLocale } from "./i18n";
import { useDrillHotkeys } from "./hooks/useDrillHotkeys";
import { useDrillNavigation } from "./hooks/useDrillNavigation";
import { useDrillSession } from "./hooks/useDrillSession";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "./motion/gsapSetup";
import { readSoundPreference, setSfxEnabled } from "./motion/sfx";
import type { ChartBridge } from "./motion/types";
import { useSlidingIndicator } from "./motion/useSlidingIndicator";
import { useMediaQuery } from "./useMediaQuery";

export default function App() {
  const locale = useLocale();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(readSoundPreference);
  const [nicknamePromptOpen, setNicknamePromptOpen] = useState(false);
  const [nicknamePromptMode, setNicknamePromptMode] = useState<"register" | "recover">("register");
  const [rankProfileOpen, setRankProfileOpen] = useState(false);
  const dismissedNicknameGamesRef = useRef<Set<string>>(new Set());

  const rootRef = useRef<HTMLElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  const chartCardRef = useRef<HTMLElement | null>(null);
  const finishStepsRef = useRef<HTMLDivElement | null>(null);
  const chartBridgeRef = useRef<ChartBridge | null>(null);
  const wasGameOverRef = useRef(false);
  const tierSfxPlayedRef = useRef(false);

  const nav = useDrillNavigation();
  const session = useDrillSession({
    activePage: nav.activePage,
    rootRef,
    chartBridgeRef,
  });

  useEffect(() => {
    setSfxEnabled(soundOn);
  }, [soundOn]);

  // 언어 전환 시 브라우저 탭 제목도 현재 언어로 맞춘다.
  useEffect(() => {
    document.title = t("app.title");
  }, [locale]);

  // PC 포인터 환경에서 커서를 은은하게 따라오는 배경 스포트라이트
  useEffect(() => {
    if (typeof window === "undefined" || prefersReducedMotion()) return;
    if (!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
    const spot = spotlightRef.current;
    if (!spot) return;

    let targetX = window.innerWidth * 0.5;
    let targetY = window.innerHeight * 0.35;
    let curX = targetX;
    let curY = targetY;
    let raf = 0;

    const step = () => {
      const dx = targetX - curX;
      const dy = targetY - curY;
      curX += dx * 0.14;
      curY += dy * 0.14;
      spot.style.setProperty("--mx", `${curX.toFixed(1)}px`);
      spot.style.setProperty("--my", `${curY.toFixed(1)}px`);
      if (Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4) {
        raf = window.requestAnimationFrame(step);
      } else {
        raf = 0;
      }
    };

    const onMove = (event: PointerEvent) => {
      targetX = event.clientX;
      targetY = event.clientY;
      spot.style.opacity = "1";
      if (!raf) raf = window.requestAnimationFrame(step);
    };
    const onLeave = () => {
      spot.style.opacity = "0";
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("mouseleave", onLeave);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  // 최초 마운트 시 헤더 타이틀 마스크 리빌
  useGSAP(
    () => {
      if (!rootRef.current || prefersReducedMotion()) return;
      const heading = rootRef.current.querySelector(".topbar .title-mask h1");
      if (heading) {
        gsap.fromTo(
          heading,
          { yPercent: 108, opacity: 0 },
          {
            yPercent: 0,
            opacity: 1,
            duration: 0.6,
            ease: EASE.slide,
            clearProps: "transform,opacity",
          },
        );
      }
    },
    { scope: rootRef },
  );

  const revealed = session.phase === "revealed";
  const holding = session.phase === "long";
  const showFinishFlow =
    !!session.round &&
    session.phase !== "idle" &&
    session.phase !== "loading" &&
    session.gameOver &&
    revealed &&
    !!session.result;
  const isFinishResultStep = showFinishFlow && session.finishStep === "result";
  const pendingTierPreview = session.record?.pending_tier_preview ?? null;
  const finishGameId = session.record?.record.game_id ?? null;
  const isArenaActive =
    nav.activePage === "game" &&
    !!session.round &&
    !session.recovery &&
    (session.phase === "playing" || session.phase === "long" || (revealed && !isFinishResultStep));

  // 디폴트 닉네임으로 완주하고 결과 화면을 열면 티어를 이어갈 닉네임을 묻는다.
  useEffect(() => {
    if (nav.activePage !== "game" || !isFinishResultStep) return;
    if (!pendingTierPreview || !finishGameId) return;
    if (dismissedNicknameGamesRef.current.has(finishGameId)) return;
    setNicknamePromptMode("register");
    setNicknamePromptOpen(true);
  }, [nav.activePage, isFinishResultStep, pendingTierPreview, finishGameId]);

  const closeNicknamePrompt = useCallback(() => {
    if (finishGameId && pendingTierPreview) {
      dismissedNicknameGamesRef.current.add(finishGameId);
    }
    setNicknamePromptOpen(false);
  }, [finishGameId, pendingTierPreview]);

  const openNicknamePrompt = useCallback(() => {
    setNicknamePromptMode("register");
    setNicknamePromptOpen(true);
  }, []);

  const openNicknameRecovery = useCallback(() => {
    setNicknamePromptMode("recover");
    setNicknamePromptOpen(true);
  }, []);

  const openRankProfile = useCallback(() => setRankProfileOpen(true), []);

  const closeRankProfile = useCallback(() => setRankProfileOpen(false), []);

  const recoverFromRankProfile = useCallback(() => {
    setRankProfileOpen(false);
    openNicknameRecovery();
  }, [openNicknameRecovery]);

  const finishStepPillRef = useSlidingIndicator(finishStepsRef, "button.active", [
    showFinishFlow,
    session.finishStep,
  ]);

  // 셔터가 열릴 때 차트 카드가 초점이 잡히며 열리는 줌 리빌
  const handleShutterOpen = useCallback(() => {
    const card = chartCardRef.current;
    if (!card || prefersReducedMotion()) return;
    gsap.fromTo(
      card,
      { scale: 0.96, filter: "blur(5px)", opacity: 0.72 },
      {
        scale: 1,
        filter: "blur(0px)",
        opacity: 1,
        duration: 0.44,
        ease: EASE.slide,
        clearProps: "transform,filter,opacity",
      },
    );
  }, []);

  // 완주 결과가 실제로 공개된 순간에만 컷인과 결과 탭 펄스를 띄운다.
  const { setFinishStep, triggerChallengeCompleteCutin } = session;
  useEffect(() => {
    if (!showFinishFlow) {
      wasGameOverRef.current = false;
      setFinishStep("chart");
      tierSfxPlayedRef.current = false;
      return;
    }
    if (wasGameOverRef.current) return;
    wasGameOverRef.current = true;
    triggerChallengeCompleteCutin();
    const resultTab = finishStepsRef.current?.querySelector<HTMLElement>("button:last-child");
    if (resultTab && !prefersReducedMotion()) {
      gsap.fromTo(
        resultTab,
        { scale: 1 },
        { scale: 1.12, duration: 0.2, yoyo: true, repeat: 2, ease: "power2.out", clearProps: "transform" },
      );
    }
  }, [showFinishFlow, setFinishStep, triggerChallengeCompleteCutin]);

  useEffect(() => {
    if (isFinishResultStep && !tierSfxPlayedRef.current) {
      tierSfxPlayedRef.current = true;
      void import("./motion/sfx").then(({ playSfx }) => playSfx("tier"));
    }
  }, [isFinishResultStep]);

  // 완주 2스텝 전환 시 진입 패널에 챕터감을 부여한다.
  useGSAP(
    () => {
      if (!showFinishFlow || prefersReducedMotion() || !rootRef.current) return;
      const panel = rootRef.current.querySelector<HTMLElement>(
        session.finishStep === "result" ? ".action-slot.is-finish-result" : ".arena-workspace",
      );
      if (!panel) return;
      gsap.fromTo(
        panel,
        { y: 10, scale: 0.99, opacity: 0 },
        {
          y: 0,
          scale: 1,
          opacity: 1,
          duration: 0.34,
          ease: "power3.out",
          clearProps: "transform,opacity",
        },
      );
    },
    { scope: rootRef, dependencies: [showFinishFlow, session.finishStep], revertOnUpdate: true },
  );

  useDrillHotkeys({
    rootRef,
    activePage: nav.activePage,
    feedbackOpen,
    phase: session.phase,
    busy: session.busy,
    pauseBusy: session.pauseBusy,
    paused: session.paused,
    hasRecovery: session.recovery !== null,
    hasRound: !!session.round,
    roundMode: session.round?.mode,
    revealed,
    hasResult: !!session.result,
    gameOver: session.gameOver,
    finishStep: session.finishStep,
    onDecide: (action) => void session.handleDecide(action),
    onAdvance: () => void session.handleAdvance(),
    onTogglePause: () => void session.handleTogglePause(),
    onNextRound: () => void session.startRound(),
    onFinishResult: () => session.setFinishStep("result"),
  });

  const entryForHud = session.view?.entry_price ?? session.result?.entry_price ?? null;
  const currentForHud = session.view?.current_price ?? null;
  const holdingPct =
    holding && entryForHud !== null && currentForHud !== null
      ? ((currentForHud - entryForHud) / entryForHud) * 100
      : 0;
  const urgentClose =
    holding &&
    !session.paused &&
    session.view?.remaining_bars !== null &&
    session.view?.remaining_bars !== undefined &&
    session.view.remaining_bars <= 5;
  const auraClass = holding
    ? holdingPct > 0
      ? "aura-profit"
      : holdingPct < 0
        ? "aura-loss"
        : ""
    : "";

  const appClasses = [
    "app",
    auraClass,
    urgentClose ? "aura-urgent" : "",
    isFinishResultStep ? "is-finish-result" : "",
    nav.activePage === "leaderboard" || nav.activePage === "player" ? "is-leaderboard" : "",
    session.phase === "idle" && nav.activePage === "game" ? "is-lobby" : "",
    isArenaActive ? "is-arena" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <main className={appClasses} ref={rootRef}>
      <a className="skip-link" href="#main-content">
        {t("app.skip")}
      </a>
      <div className="cockpit-ambient" aria-hidden="true">
        <div className="cockpit-spotlight" ref={spotlightRef} />
        <div className="cockpit-scanline" />
      </div>

      <div className="app-shell">
        {nav.activePage === "replay" ? (
          <div id="main-content" className="workspace-body">
            <ReplayPage records={session.replays} onBack={nav.closeReplay} />
          </div>
        ) : nav.activePage === "leaderboard" ? (
          <div id="main-content" className="workspace-body">
            <LeaderboardPage
              initialYears={session.years}
              gameId={session.leaderboardGameId}
              myNickname={session.nickname}
              onBack={nav.closeLeaderboard}
              onPlayerStats={nav.openPlayerStats}
            />
          </div>
        ) : nav.activePage === "player" ? (
          <div id="main-content" className="workspace-body">
            <PlayerStatsPage
              nickname={nav.playerNickname}
              myNickname={session.nickname}
              onBack={nav.closePlayerStats}
              onNavigate={nav.openPlayerStats}
            />
          </div>
        ) : (
          <>
            <TopBar
              capitalKrw={session.capitalKrw}
              totalReturnPct={session.totalReturnPct}
              cumulativeDays={session.cumulativeDays}
              totalTargetDays={session.totalTargetDays}
              years={session.years}
              capitalDelta={session.capitalDelta}
              onClearCapitalDelta={session.clearCapitalDelta}
              streakView={session.streakView}
              soundOn={soundOn}
              onToggleSound={() => setSoundOn((prev) => !prev)}
              showHome={
                session.phase === "playing" ||
                session.phase === "long" ||
                session.phase === "revealed" ||
                !!session.recovery
              }
              onHome={session.goHome}
              onOpenLeaderboard={nav.openLeaderboard}
              onOpenReplay={nav.openReplay}
              onOpenFeedback={() => setFeedbackOpen(true)}
            />

            <div id="main-content" className="workspace-body">
              {session.recovery ? (
                <section className="recovery-card" role="alert">
                  <h2>
                    {session.recovery === "round-lost"
                      ? t("app.recovery.roundLostTitle")
                      : t("app.recovery.sessionTitle")}
                  </h2>
                  <p>
                    {session.recovery === "round-lost"
                      ? t("app.recovery.roundLostBody")
                      : t("app.recovery.sessionBody")}
                  </p>
                  <div className="recovery-actions">
                    <button
                      type="button"
                      className="action-button primary"
                      onClick={() => {
                        if (session.recovery === "round-lost") void session.startRound();
                        else void session.startNewGame();
                      }}
                    >
                      {session.recovery === "round-lost"
                        ? t("app.recovery.roundLostCta")
                        : t("app.recovery.sessionCta")}
                    </button>
                    <button type="button" className="action-button secondary" onClick={session.goHome}>
                      {t("app.recovery.home")}
                    </button>
                  </div>
                </section>
              ) : (
                <>
                  {session.error && (
                    <div className="error-banner" role="alert">
                      <span>{session.error}</span>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          session.clearError();
                          session.retryError();
                        }}
                      >
                        {t("app.errorRetry")}
                      </button>
                    </div>
                  )}

                  {session.phase === "idle" && (
                    <LobbyView
                      selectedYears={session.selectedYears}
                      onSelectYears={session.setSelectedYears}
                      selectedMode={session.selectedMode}
                      onSelectMode={session.setSelectedMode}
                      benchmark={session.benchmarkOf(session.selectedYears)}
                      inProgress={session.inProgress}
                      gameOver={session.gameOver}
                      gameSession={session.gameSession}
                      cumulativeDays={session.cumulativeDays}
                      totalTargetDays={session.totalTargetDays}
                      rankProfile={session.rankProfile}
                      onOpenRankProfile={openRankProfile}
                      onResume={() => void session.launchRound(session.gameSession, session.capitalKrw)}
                      onStartNew={() => void session.startNewGame()}
                    />
                  )}

                  {session.phase === "loading" && (
                    <section className="skeleton-card" aria-label={t("app.loadingAria")}>
                      <div className="skeleton-line short" />
                      <div className="skeleton-chart" />
                      <p className="loading-note">{t("app.loadingNote")}</p>
                    </section>
                  )}

                  {session.round && session.phase !== "idle" && session.phase !== "loading" && (
                    <>
                      {showFinishFlow && (
                        <div
                          className="finish-steps"
                          ref={finishStepsRef}
                          role="tablist"
                          aria-label={t("app.finishStepsAria")}
                        >
                          <span className="sliding-pill" ref={finishStepPillRef} aria-hidden="true" />
                          <button
                            type="button"
                            role="tab"
                            aria-selected={session.finishStep === "chart"}
                            className={session.finishStep === "chart" ? "active" : ""}
                            onClick={() => {
                              if (session.finishStep !== "chart") {
                                void import("./motion/sfx").then(({ playSfx }) => playSfx("tick"));
                                session.setFinishStep("chart");
                              }
                            }}
                          >
                            <span className="step-num">1</span>
                            {t("app.finishStepChart")}
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={session.finishStep === "result"}
                            className={session.finishStep === "result" ? "active" : ""}
                            onClick={() => {
                              if (session.finishStep !== "result") {
                                session.setFinishStep("result");
                              }
                            }}
                          >
                            <span className="step-num">2</span>
                            {t("app.finishStepResult")}
                            {pendingTierPreview && (
                              <span
                                className="tab-attention"
                                aria-label={t("app.finishStepNicknameNeeded")}
                              />
                            )}
                          </button>
                        </div>
                      )}

                      {isFinishResultStep && session.result ? (
                        <div className="action-slot is-finish-result" aria-live="polite">
                          <FinishPanel
                            years={session.years}
                            record={session.record}
                            rankProfile={session.rankProfile}
                            busy={session.recordBusy}
                            error={session.recordError}
                            totalReturnPct={session.totalReturnPct}
                            benchmark={session.benchmark}
                            cumulativeDays={session.cumulativeDays}
                            tradesCount={session.tradesCount}
                            winTradesCount={session.winTradesCount}
                            equityCurve={session.analytics.equityCurve}
                            lastRoundBars={session.result.reveal_bars ?? session.bars}
                            shareData={session.shareData}
                            onRetryRecord={session.retrySaveRecord}
                            onOpenNicknamePrompt={openNicknamePrompt}
                            onLeaderboard={() => nav.openLeaderboard()}
                            onPlayerStats={() => nav.openPlayerStats(session.nickname)}
                            onRestart={() => void session.startNewGame()}
                          />
                        </div>
                      ) : (
                        <ArenaWorkspace
                          round={session.round}
                          view={session.view}
                          bars={session.bars}
                          markers={session.markers}
                          phase={session.phase}
                          isDesktop={isDesktop}
                          busy={session.busy}
                          pauseBusy={session.pauseBusy}
                          paused={session.paused}
                          hasRecovery={session.recovery !== null}
                          gameOver={session.gameOver}
                          selectedMode={session.selectedMode}
                          capitalKrw={session.capitalKrw}
                          cumulativeDays={session.cumulativeDays}
                          totalTargetDays={session.totalTargetDays}
                          tradesCount={session.tradesCount}
                          winRatePct={session.winRatePct}
                          roundsPlayed={session.roundsPlayed}
                          currentStreak={session.currentStreak}
                          equityCurve={session.analytics.equityCurve}
                          gameHistory={session.gameHistory}
                          revealView={session.revealView}
                          onRevealView={session.setRevealView}
                          fx={session.fx}
                          beatKey={session.beatKey}
                          chartCardRef={chartCardRef}
                          chartBridgeRef={chartBridgeRef}
                          onDecide={(action) => void session.handleDecide(action)}
                          onAdvance={() => void session.handleAdvance()}
                          onTogglePause={() => void session.handleTogglePause()}
                          onNextOrFinish={() => {
                            if (session.gameOver) session.setFinishStep("result");
                            else void session.startRound();
                          }}
                          onRestart={() => void session.startNewGame()}
                        />
                      )}
                    </>
                  )}
                </>
              )}
            </div>

            {!isArenaActive && (
              <footer className="app-footer">
                {t("app.footer")}
              </footer>
            )}
          </>
        )}

        <KineticCutin event={session.cutin} onDone={session.clearCutin} />

        <MatchmakingShutter
          active={session.phase === "loading"}
          years={session.years}
          mode={session.round?.mode ?? session.selectedMode}
          outcome={session.shutterOutcome}
          onOpen={handleShutterOpen}
        />

        <RankProfileModal
          open={rankProfileOpen}
          profile={session.rankProfile}
          onClose={closeRankProfile}
          onRecover={recoverFromRankProfile}
        />

        <NicknamePromptModal
          open={nicknamePromptOpen}
          mode={nicknamePromptMode}
          pendingPreview={pendingTierPreview}
          busy={session.recordBusy}
          error={session.recordError}
          onClose={closeNicknamePrompt}
          onRegister={session.handlePatchNickname}
          onProfileChanged={session.refreshRankProfile}
        />

        <FeedbackModal
          open={feedbackOpen}
          onClose={() => setFeedbackOpen(false)}
          phase={session.phase}
          years={session.selectedYears}
          mode={session.selectedMode}
          roundId={session.round?.round_id ?? null}
          nickname={session.nickname}
        />
      </div>
    </main>
  );
}
