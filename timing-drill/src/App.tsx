import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FinishPanel } from "./components/FinishPanel";
import { KineticCutin } from "./components/KineticCutin";
import { LobbyView } from "./components/LobbyView";
import { MatchmakingShutter } from "./components/MatchmakingShutter";
import { TopBar } from "./components/TopBar";
import { t, useLocale } from "./i18n";
import { useDrillHotkeys } from "./hooks/useDrillHotkeys";
import { useDrillNavigation } from "./hooks/useDrillNavigation";
import { useDrillSession } from "./hooks/useDrillSession";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "./motion/gsapSetup";
import type { ChartBridge } from "./motion/types";
import { useSlidingIndicator } from "./motion/useSlidingIndicator";
import { useMediaQuery } from "./useMediaQuery";

// 첫 화면(로비)에서 필요 없는 화면은 필요해질 때만 불러온다. 차트 라이브러리가 포함된
// 아레나는 시작 의도·유휴 시간에 미리 불러와 클릭 후 로딩이 드러나지 않게 한다.
// 완주 결과(FinishPanel)는 지연 로딩하지 않는다. 결과 데이터는 이미 클라이언트 상태에
// 있고 서버 결과가 없어도 렌더링되는데, 게임 종료 시점에 처음 청크를 받으면 LTE·배포
// 직후 해시가 어긋난 환경에서 청크 로딩 실패가 무한 스켈레톤으로 드러난다.
const ArenaWorkspace = lazy(() =>
  import("./components/ArenaWorkspace").then((module) => ({ default: module.ArenaWorkspace })),
);
const FeedbackModal = lazy(() =>
  import("./components/FeedbackModal").then((module) => ({ default: module.FeedbackModal })),
);
const LeaderboardPage = lazy(() =>
  import("./components/LeaderboardPage").then((module) => ({ default: module.LeaderboardPage })),
);
const NicknamePromptModal = lazy(() =>
  import("./components/NicknamePromptModal").then((module) => ({
    default: module.NicknamePromptModal,
  })),
);
const PlayerStatsPage = lazy(() =>
  import("./components/PlayerStatsPage").then((module) => ({ default: module.PlayerStatsPage })),
);
const ReplayPage = lazy(() =>
  import("./components/ReplayPage").then((module) => ({ default: module.ReplayPage })),
);

// 프리로드 실패(배포 직후 해시 불일치 등)는 조용히 흘려보낸다. 실제 전환 시
// lazy가 다시 받아오므로 여기서 잡지 않으면 미처리 거부로 남는다.
const preloadArenaWorkspace = () => {
  void import("./components/ArenaWorkspace").catch(() => undefined);
};
const preloadFeedbackModal = () => {
  void import("./components/FeedbackModal").catch(() => undefined);
};
const preloadLeaderboardPage = () => {
  void import("./components/LeaderboardPage").catch(() => undefined);
};
const preloadNicknamePromptModal = () => {
  void import("./components/NicknamePromptModal").catch(() => undefined);
};
const preloadPlayerStatsPage = () => {
  void import("./components/PlayerStatsPage").catch(() => undefined);
};
const preloadReplayPage = () => {
  void import("./components/ReplayPage").catch(() => undefined);
};

const CHUNK_RELOAD_KEY = "timing-drill:chunk-reload-at";
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;
/** 이 시간 안에 청크가 도착하지 않으면 느린 연결로 보고 복구 수단을 드러낸다. */
const SLOW_CHUNK_MS = 8_000;

/** 새 해시의 index.html을 다시 받아오도록 강제 새로고침한다. */
function reloadForFreshChunk() {
  try {
    window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
    // 이전 버전의 일회성 가드 키도 함께 지운다.
    window.sessionStorage.removeItem("timing-drill:chunk-reload");
  } catch {
    // storage를 쓸 수 없는 환경에서는 그냥 새로고침한다.
  }
  window.location.reload();
}

/** 청크·렌더 오류 시 로딩 스켈레톤이 아니라 복구 수단을 보여준다. */
function ChunkErrorFallback({ onEscape }: { onEscape?: () => void }) {
  useLocale();
  return (
    <section className="recovery-card" role="alert">
      <h2>{t("common.loadFailedTitle")}</h2>
      <p>{t("common.loadFailedBody")}</p>
      <div className="recovery-actions">
        <button type="button" className="action-button primary" onClick={reloadForFreshChunk}>
          {t("common.reload")}
        </button>
        {onEscape && (
          <button type="button" className="action-button secondary" onClick={onEscape}>
            {t("app.recovery.home")}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * 지연 로딩 폴백. 네트워크가 멈춰 일정 시간 지나도 청크가 도착하지 않으면
 * 무한 스켈레톤 대신 새로고침·돌아가기 수단을 드러낸다.
 */
function PageLoadingFallback({ onEscape }: { onEscape?: () => void }) {
  useLocale();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_CHUNK_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <section className="skeleton-card" aria-label={t("common.loading")}>
      <div className="skeleton-line short" />
      <div className="skeleton-chart" />
      {slow ? (
        <>
          <p className="loading-note">{t("common.slowLoading")}</p>
          <div className="recovery-actions">
            <button type="button" className="action-button secondary" onClick={reloadForFreshChunk}>
              {t("common.reload")}
            </button>
            {onEscape && (
              <button type="button" className="action-button secondary" onClick={onEscape}>
                {t("app.recovery.home")}
              </button>
            )}
          </div>
        </>
      ) : (
        <p className="loading-note">{t("common.loading")}</p>
      )}
    </section>
  );
}

/**
 * 청크 로드 실패(stale 인덱스 캐시 등) 시 백지가 되지 않도록 새 배포본을 받아
 * 새로고침한다. 가드는 탭 수명이 아닌 시간 기준이라, 긴 플레이 세션 중 배포가
 * 여러 번 겹쳐도 다시 시도할 수 있고 쿨다운 안에서는 무한 새로고침 대신
 * 오류 화면(새로고침·처음으로)을 보여준다.
 */
class LazyChunkBoundary extends Component<
  { children: ReactNode; fallback: ReactNode; onEscape?: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    try {
      const now = Date.now();
      const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
      if (now - last < CHUNK_RELOAD_COOLDOWN_MS) return;
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
      window.location.reload();
    } catch {
      // storage를 쓸 수 없는 환경에서는 폴백 표시만 유지한다.
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    // 모달(onEscape 없음)은 기존처럼 조용히 접고, 독립 화면은 복구 화면을 띄운다.
    return this.props.onEscape ? (
      <ChunkErrorFallback onEscape={this.props.onEscape} />
    ) : (
      this.props.fallback
    );
  }
}

export default function App() {
  const locale = useLocale();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // 종료 애니메이션을 위해 피드백 모달은 한 번 열린 뒤로는 마운트를 유지한다.
  const [feedbackMounted, setFeedbackMounted] = useState(false);
  const [nicknamePromptOpen, setNicknamePromptOpen] = useState(false);
  const dismissedNicknameGamesRef = useRef<Set<string>>(new Set());

  const rootRef = useRef<HTMLElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  const spotlightCoreRef = useRef<HTMLDivElement | null>(null);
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

  // 언어 전환 시 브라우저 탭 제목도 현재 언어로 맞춘다.
  useEffect(() => {
    document.title = t("app.title");
  }, [locale]);

  // PC 포인터 환경에서 커서를 은은하게 따라오는 배경 스포트라이트
  useEffect(() => {
    if (typeof window === "undefined" || prefersReducedMotion()) return;
    if (!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
    const spot = spotlightRef.current;
    const core = spotlightCoreRef.current;
    if (!spot || !core) return;

    let targetX = window.innerWidth * 0.5;
    let targetY = window.innerHeight * 0.35;
    let curX = targetX;
    let curY = targetY;
    let raf = 0;

    // 배경 변수 갱신은 매 프레임 전체 화면 리페인트를 유발하므로 그라데이션 레이어를 transform으로 옮긴다.
    core.style.transform = `translate3d(${(curX - 460).toFixed(1)}px, ${(curY - 460).toFixed(1)}px, 0)`;

    const step = () => {
      const dx = targetX - curX;
      const dy = targetY - curY;
      curX += dx * 0.14;
      curY += dy * 0.14;
      core.style.transform = `translate3d(${(curX - 460).toFixed(1)}px, ${(curY - 460).toFixed(1)}px, 0)`;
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

  // 로비에서 유휴 시간이 생기면 아레나 청크를 먼저 받아 둔다. 시작 클릭 시점의 로딩을 줄인다.
  useEffect(() => {
    const preload = () => preloadArenaWorkspace();
    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(preload, { timeout: 4000 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timer = window.setTimeout(preload, 2500);
    return () => window.clearTimeout(timer);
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
    setNicknamePromptOpen(true);
  }, [nav.activePage, isFinishResultStep, pendingTierPreview, finishGameId]);

  const closeNicknamePrompt = useCallback(() => {
    if (finishGameId && pendingTierPreview) {
      dismissedNicknameGamesRef.current.add(finishGameId);
    }
    setNicknamePromptOpen(false);
  }, [finishGameId, pendingTierPreview]);

  const openNicknamePrompt = useCallback(() => {
    setNicknamePromptOpen(true);
  }, []);

  const openFeedback = useCallback(() => {
    setFeedbackMounted(true);
    setFeedbackOpen(true);
  }, []);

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

  // 완주 흐름이 시작되면 닉네임 모달 청크를 결과 탭을 누르기 전에 받아 둔다.
  // 결과 패널 자체는 정적 임포트라 탭을 누르는 즉시 클라이언트 상태로 렌더링된다.
  // 결과 화면의 리더보드·내 통계 버튼도 lazy 페이지라, 탭 시점에 처음 받으면
  // 느린 연결에서 스켈레톤이 오래 드러나므로 유휴 시간에 함께 미리 받아 둔다.
  useEffect(() => {
    if (!showFinishFlow) return;
    preloadNicknamePromptModal();
    const preloadPages = () => {
      preloadLeaderboardPage();
      preloadPlayerStatsPage();
    };
    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(preloadPages, { timeout: 5000 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timer = window.setTimeout(preloadPages, 2500);
    return () => window.clearTimeout(timer);
  }, [showFinishFlow]);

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

  // 지연 로딩 페이지들의 폴백. 라운드 로딩 문구(app.loadingNote)를 여기 재사용하면
  // 결과·통계 같은 무관한 화면에서 "랜덤 종목과 시점을 고르고 있어요"로 잘못 보인다.
  // 화면마다 탈출 경로가 달라 onEscape를 넘겨, 오래 걸릴 때의 복구 버튼에 쓴다.
  const renderPageFallback = (onEscape?: () => void) => (
    <PageLoadingFallback onEscape={onEscape} />
  );

  return (
    <main className={appClasses} ref={rootRef}>
      <a className="skip-link" href="#main-content">
        {t("app.skip")}
      </a>
      <div className="cockpit-ambient" aria-hidden="true">
        <div className="cockpit-spotlight" ref={spotlightRef}>
          <div className="cockpit-spotlight-core" ref={spotlightCoreRef} />
        </div>
        <div className="cockpit-scanline" />
      </div>

      <div className="app-shell">
        {nav.activePage === "replay" ? (
          <div id="main-content" className="workspace-body">
            <LazyChunkBoundary fallback={renderPageFallback(nav.closeReplay)} onEscape={nav.closeReplay}>
              <Suspense fallback={renderPageFallback(nav.closeReplay)}>
                <ReplayPage records={session.replays} onBack={nav.closeReplay} />
              </Suspense>
            </LazyChunkBoundary>
          </div>
        ) : nav.activePage === "leaderboard" ? (
          <div id="main-content" className="workspace-body">
            <LazyChunkBoundary
              fallback={renderPageFallback(nav.closeLeaderboard)}
              onEscape={nav.closeLeaderboard}
            >
              <Suspense fallback={renderPageFallback(nav.closeLeaderboard)}>
                <LeaderboardPage
                  initialYears={session.years}
                  gameId={session.leaderboardGameId}
                  myNickname={session.nickname}
                  onBack={nav.closeLeaderboard}
                  onPlayerStats={nav.openPlayerStats}
                />
              </Suspense>
            </LazyChunkBoundary>
          </div>
        ) : nav.activePage === "player" ? (
          <div id="main-content" className="workspace-body">
            <LazyChunkBoundary
              fallback={renderPageFallback(nav.closePlayerStats)}
              onEscape={nav.closePlayerStats}
            >
              <Suspense fallback={renderPageFallback(nav.closePlayerStats)}>
                <PlayerStatsPage
                  nickname={nav.playerNickname}
                  onBack={nav.closePlayerStats}
                  onNavigate={nav.openPlayerStats}
                />
              </Suspense>
            </LazyChunkBoundary>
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
              showHome={
                session.phase === "playing" ||
                session.phase === "long" ||
                session.phase === "revealed" ||
                !!session.recovery
              }
              onHome={session.goHome}
              onOpenLeaderboard={nav.openLeaderboard}
              onOpenReplay={nav.openReplay}
              onOpenFeedback={openFeedback}
              onOpenMyStats={() => nav.openPlayerStats(session.nickname)}
              rankProfile={session.rankProfile}
              onLeaderboardIntent={preloadLeaderboardPage}
              onReplayIntent={preloadReplayPage}
              onFeedbackIntent={preloadFeedbackModal}
              onMyStatsIntent={preloadPlayerStatsPage}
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
                      cumulativeDays={session.cumulativeDays}
                      totalTargetDays={session.totalTargetDays}
                      onResume={() => void session.launchRound(session.gameSession, session.capitalKrw)}
                      onStartNew={() => void session.startNewGame()}
                      onStartIntent={preloadArenaWorkspace}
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
                            onLeaderboardIntent={preloadLeaderboardPage}
                            onPlayerStats={() => nav.openPlayerStats(session.nickname)}
                            onPlayerStatsIntent={preloadPlayerStatsPage}
                            onDone={session.goHome}
                          />
                        </div>
                      ) : (
                        <LazyChunkBoundary
                          fallback={renderPageFallback(session.goHome)}
                          onEscape={session.goHome}
                        >
                          <Suspense fallback={renderPageFallback(session.goHome)}>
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
                          aiEnabled={session.aiEnabled}
                          onToggleAi={session.onToggleAi}
                          onDecide={(action) => void session.handleDecide(action)}
                          onAdvance={() => void session.handleAdvance()}
                          onTogglePause={() => void session.handleTogglePause()}
                          onNextOrFinish={() => {
                            if (session.gameOver) session.setFinishStep("result");
                            else void session.startRound();
                          }}
                          onRestart={() => void session.startNewGame()}
                            />
                          </Suspense>
                        </LazyChunkBoundary>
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

        {nicknamePromptOpen && (
          <LazyChunkBoundary fallback={null}>
            <Suspense fallback={null}>
              <NicknamePromptModal
                open={nicknamePromptOpen}
                mode="register"
                pendingPreview={pendingTierPreview}
                busy={session.recordBusy}
                error={session.recordError}
                onClose={closeNicknamePrompt}
                onRegister={session.handlePatchNickname}
                onProfileChanged={session.refreshRankProfile}
              />
            </Suspense>
          </LazyChunkBoundary>
        )}

        {feedbackMounted && (
          <LazyChunkBoundary fallback={null}>
            <Suspense fallback={null}>
              <FeedbackModal
                open={feedbackOpen}
                onClose={() => setFeedbackOpen(false)}
                phase={session.phase}
                years={session.selectedYears}
                mode={session.selectedMode}
                roundId={session.round?.round_id ?? null}
                nickname={session.nickname}
              />
            </Suspense>
          </LazyChunkBoundary>
        )}
      </div>
    </main>
  );
}
