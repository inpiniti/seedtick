import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { SeriesMarker, Time, UTCTimestamp } from "lightweight-charts";
import { Volume2, VolumeX } from "lucide-react";
import {
  advanceRound,
  createRound,
  decide,
  fetchBenchmarks,
  isRoundAlreadyEnded,
  isRoundLost,
  isSessionExpired,
  saveRecord,
  setRoundPaused,
  startGame,
  updateNickname,
  viewRound,
} from "./api";
import { buildAnalytics } from "./analytics";
import { getClientId } from "./clientId";
import { CandleChart } from "./components/CandleChart";
import { ChartFxOverlay } from "./components/ChartFxOverlay";
import { DecisionBar } from "./components/DecisionBar";
import { FeedbackModal } from "./components/FeedbackModal";
import { FinishPanel } from "./components/FinishPanel";
import { KineticCutin, type CutinEvent } from "./components/KineticCutin";
import { LeaderboardPage } from "./components/LeaderboardPage";
import { LiveHud } from "./components/LiveHud";
import { MatchmakingShutter, type ShutterOutcome } from "./components/MatchmakingShutter";
import { PlayerStatsPage } from "./components/PlayerStatsPage";
import { ReplayPage } from "./components/ReplayPage";
import { RevealPanel } from "./components/RevealPanel";
import { SessionTracker } from "./components/SessionTracker";
import { ThemeToggle } from "./components/ThemeToggle";
import { Week52Gauge } from "./components/Week52Gauge";
import { spawnButtonRipple, triggerHotkeyFeedback } from "./motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "./motion/gsapSetup";
import { playSfx, readSoundPreference, setSfxEnabled } from "./motion/sfx";
import type { ChartBridge, FxEvent } from "./motion/types";
import { useOdometer } from "./motion/useOdometer";
import { useScrambleText } from "./motion/useScrambleText";
import { useSlidingIndicator } from "./motion/useSlidingIndicator";
import { MARKET_LABELS, marketBadgeClass } from "./markets";
import { buildResultMarkers } from "./markers";
import {
  REPLAY_STORAGE_KEY,
  appendReplay,
  buildReplayRecord,
  isReplayRecord,
  type ReplayRecord,
} from "./replay";
import { SHARE_SITE_URL, type ShareCardData } from "./shareCard";
import { tierOf, targetDays } from "./tier";
import { useMediaQuery } from "./useMediaQuery";
import { usePersistedState } from "./usePersistedState";
import type {
  Bar,
  BenchmarkInfo,
  ChallengeYears,
  DecisionResult,
  GameSession,
  RecordResponse,
  RoundCreated,
  RoundSummary,
  TimingMode,
  Tone,
  UserAction,
  ViewResponse,
} from "./types";

type Phase = "idle" | "loading" | "playing" | "long" | "revealed";
/** 게임 화면과 독립 순위표·리플레이·공개 통계 화면을 구분한다. */
type Page = "game" | "leaderboard" | "replay" | "player";

/** /player/:nickname 경로에서 공개 통계 대상 닉네임을 읽는다. */
function readPlayerNickname(): string | null {
  if (typeof window === "undefined") return null;
  const match = window.location.pathname.match(/^\/player\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return null;
  }
}

function readPage(): Page {
  if (typeof window === "undefined") return "game";
  const path = window.location.pathname;
  if (path.startsWith("/leaderboard")) return "leaderboard";
  if (path === "/replay") return "replay";
  return readPlayerNickname() ? "player" : "game";
}
/** 완주 후 2스텝 화면(1: 마지막 차트 리뷰, 2: 완주 결과 요약). */
type FinishStep = "chart" | "result";
/** 라운드 소실·세션 만료처럼 사용자가 직접 복구를 선택해야 하는 상태. */
type Recovery = "round-lost" | "session-expired" | null;

const MODES: { value: TimingMode; label: string; caption: string }[] = [
  { value: "1s", label: "1초", caption: "빠르게 감 잡기" },
  { value: "3s", label: "3초", caption: "여유 있게 보기" },
  { value: "5s", label: "5초", caption: "천천히 분석하기" },
  { value: "manual", label: "수동", caption: "봉을 직접 넘겨요" },
];

const MODE_BEAT_MS: Record<TimingMode, number> = {
  "1s": 1000,
  "3s": 3000,
  "5s": 5000,
  manual: 0,
};

const CHALLENGES: { value: ChallengeYears; label: string; caption: string }[] = [
  { value: 1, label: "1년", caption: "약 250일 · 스피드전" },
  { value: 3, label: "3년", caption: "약 750일 · 밸런스" },
  { value: 5, label: "5년", caption: "약 1,250일 · 챌린지" },
  { value: 10, label: "10년", caption: "약 2,500일 · 마라톤" },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "잠시 연결이 어려워요. 다시 시도해 주세요.";
}

const INITIAL_CAPITAL_KRW = 10_000_000;
/** 벤치마크 조회 실패 시 쓰는 S&P 500 기간별 가격 상승 추정치. */
const FALLBACK_BENCHMARKS: Record<ChallengeYears, BenchmarkInfo> = {
  1: { symbol: "SPY", name: "S&P 500 (추정)", years: 1, return_pct: 12, start_date: "", end_date: "" },
  3: { symbol: "SPY", name: "S&P 500 (추정)", years: 3, return_pct: 40, start_date: "", end_date: "" },
  5: { symbol: "SPY", name: "S&P 500 (추정)", years: 5, return_pct: 80, start_date: "", end_date: "" },
  10: { symbol: "SPY", name: "S&P 500 (추정)", years: 10, return_pct: 200, start_date: "", end_date: "" },
};
/** 새 봉 조회가 여러 번 연달아 실패했을 때만 알려준다. 폴링은 계속 재시도한다. */
const POLL_ERROR = "새 봉을 불러오지 못했어요. 다시 연결할게요.";

function signedPct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function krw(value: number): string {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function isChallengeYears(value: unknown): value is ChallengeYears {
  return value === 1 || value === 3 || value === 5 || value === 10;
}

function isGameSession(value: unknown): value is GameSession {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.game_id === "string" &&
    isChallengeYears(item.challenge_years) &&
    typeof item.target_days === "number" &&
    typeof item.cumulative_days === "number" &&
    typeof item.capital_krw === "number" &&
    typeof item.game_token === "string"
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRoundSummary(value: unknown): value is RoundSummary {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.gameId === "string" &&
    typeof row.roundId === "string" &&
    (row.action === "SELL" || row.action === "PASS" || row.action === "AUTO_SELL" || row.action === "AUTO_PASS") &&
    isFiniteNumber(row.pnlPct) &&
    isFiniteNumber(row.pnlKrw) &&
    isFiniteNumber(row.holdingBars) &&
    isFiniteNumber(row.gameDays) &&
    isFiniteNumber(row.capitalAfter) &&
    isFiniteNumber(row.cumulativeDaysAfter)
  );
}

export default function App() {
  // 레이아웃 위치가 달라지는 HUD·해답 패널만 분기하고, 스타일은 CSS가 담당한다.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [phase, setPhase] = useState<Phase>("idle");
  const [round, setRound] = useState<RoundCreated | null>(null);
  const [view, setView] = useState<ViewResponse | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [markers, setMarkers] = useState<SeriesMarker<Time>[]>([]);
  const [revealView, setRevealView] = useState<"full" | "trade">("full");
  const [finishStep, setFinishStep] = useState<FinishStep>("chart");
  const [busy, setBusy] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<Recovery>(null);
  // 게임 시작 전에 고른 봉 진행 방식. 다음 라운드와 새로고침 후에도 유지한다.
  const [selectedMode, setSelectedMode] = usePersistedState<TimingMode>(
    "timing-drill:v1:mode",
    "1s",
    (value): value is TimingMode =>
      value === "1s" || value === "3s" || value === "5s" || value === "manual",
  );
  const [selectedYears, setSelectedYears] = usePersistedState<ChallengeYears>(
    "timing-drill:v2:years",
    3,
    isChallengeYears,
  );
  // 서버가 서명한 게임 세션. 새로고침 후에도 이어하기에 쓴다.
  const [gameSession, setGameSession] = usePersistedState<GameSession | null>(
    "timing-drill:v2:game",
    null,
    (value): value is GameSession | null => value === null || isGameSession(value),
  );
  const [nickname, setNickname] = usePersistedState(
    "timing-drill:v2:nickname",
    "아무개",
    (value): value is string => typeof value === "string",
  );
  // 자산과 진행 일수는 라운드가 바뀌거나 새로고침해도 유지한다.
  const [capitalKrw, setCapitalKrw] = usePersistedState(
    "timing-drill:v1:capital",
    INITIAL_CAPITAL_KRW,
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value) && value >= 0,
  );
  const [cumulativeDays, setCumulativeDays] = usePersistedState(
    "timing-drill:v1:days",
    0,
    (value): value is number =>
      typeof value === "number" && Number.isInteger(value) && value >= 0,
  );
  // 라운드별 매매 기록. 자산 곡선·처분 효과·공유 카드가 같은 배열을 쓴다.
  const [history, setHistory] = usePersistedState<RoundSummary[]>(
    "timing-drill:v2:history",
    [],
    (value): value is RoundSummary[] => Array.isArray(value) && value.every(isRoundSummary),
  );
  // 라운드별 타임라인 리플레이. 서버로 보내지 않고 이 브라우저에만 저장한다.
  const [replays, setReplays] = usePersistedState<ReplayRecord[]>(
    REPLAY_STORAGE_KEY,
    [],
    (value): value is ReplayRecord[] => Array.isArray(value) && value.every(isReplayRecord),
  );
  const [benchmarks, setBenchmarks] = useState<BenchmarkInfo[]>([]);
  const [record, setRecord] = useState<RecordResponse | null>(null);
  const [recordBusy, setRecordBusy] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  // 순위표는 팝업이 아닌 별도 페이지이며 /leaderboard URL과 동기화한다.
  const [activePage, setActivePage] = useState<Page>(readPage);
  // 닉네임별 통계 화면의 대상. 순위표/결과 화면에서 넘어올 때 갱신한다.
  const [playerNickname, setPlayerNickname] = useState<string>(
    () => readPlayerNickname() ?? "아무개",
  );
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // view 폴링이 같은 결과를 여러 번 줘도 손익은 라운드당 한 번만 반영한다.
  const settledRoundsRef = useRef<Set<string>>(new Set());
  // 결정 요청 전에 시작된 view 응답이 새 상태를 덮어쓰지 않도록 구분한다.
  const decisionSeqRef = useRef(0);
  // 완주 기록은 한 게임당 한 번만 자동 저장한다.
  const recordingRef = useRef<Set<string>>(new Set());
  // 순위표·리플레이 진입 시 자동 일시정지는 한 번만 요청한다.
  const awayPauseRef = useRef(false);
  // 오류 배너의 '다시 시도하기'가 실패한 요청을 다시 보내도록 한다.
  const retryRef = useRef<() => void>(() => {});

  // ── 모션 레이어 상태 (서버 상태·세션 복구 로직과 완전히 분리) ──
  const [soundOn, setSoundOn] = useState(readSoundPreference);
  // 로딩 셔터가 정상 진입(락온)인지 에러 복귀(즉시 닫힘)인지 구분한다.
  const [shutterOutcome, setShutterOutcome] = useState<ShutterOutcome>("success");
  const [fx, setFx] = useState<FxEvent | null>(null);
  // 새 봉 도착 때마다 박자 게이지의 CSS 애니메이션을 다시 시작하는 키.
  const [beatKey, setBeatKey] = useState(0);
  const [cutin, setCutin] = useState<CutinEvent | null>(null);
  const [streakView, setStreakView] = useState<{ value: number; breaking: boolean }>({
    value: 0,
    breaking: false,
  });
  const [streamCount, setStreamCount] = useState(0);
  const [capitalDelta, setCapitalDelta] = useState<{ id: number; amount: number } | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const lobbyRef = useRef<HTMLElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  const chartCardRef = useRef<HTMLElement | null>(null);
  const yearsSelectRef = useRef<HTMLDivElement | null>(null);
  const modeSelectRef = useRef<HTMLDivElement | null>(null);
  const finishStepsRef = useRef<HTMLDivElement | null>(null);
  const marketBadgeRef = useRef<HTMLSpanElement | null>(null);
  const stockNameRef = useRef<HTMLSpanElement | null>(null);
  const deltaRef = useRef<HTMLSpanElement | null>(null);
  const chartBridgeRef = useRef<ChartBridge | null>(null);
  const streakBadgeRef = useRef<HTMLSpanElement | null>(null);
  const streakTimerRef = useRef<number | null>(null);
  const fxIdRef = useRef(0);
  const cutinIdRef = useRef(0);
  const wasGameOverRef = useRef(false);
  const deltaIdRef = useRef(0);
  const lastBeatRef = useRef<string | null>(null);
  const tierSfxPlayedRef = useRef(false);
  const glitchTimerRef = useRef<number | null>(null);
  const sheenTimerRef = useRef<number | null>(null);

  const yearsPillRef = useSlidingIndicator(yearsSelectRef, ".year-option.selected", [
    phase,
    activePage,
    selectedYears,
  ]);
  const modePillRef = useSlidingIndicator(modeSelectRef, ".mode-option.selected", [
    phase,
    activePage,
    selectedMode,
  ]);

  useEffect(() => {
    setSfxEnabled(soundOn);
  }, [soundOn]);

  // PC 포인터 환경에서 커서를 은은하게 따라오는 배경 스포트라이트 (대기 시 rAF 자동 중단).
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

  // 같은 결과가 여러 번 폴링돼도 컷인은 한 번만 발사한다.
  const firedCutinKeysRef = useRef<Set<string>>(new Set());
  const maybeFireResultCutin = useCallback((result: DecisionResult | null) => {
    if (!result) return;
    const isTrade = result.action === "SELL" || result.action === "AUTO_SELL";
    const isPass = result.action === "PASS" || result.action === "AUTO_PASS";
    const key = `${result.action}:${result.entry_time ?? 0}:${result.pnl_pct.toFixed(3)}`;
    if (firedCutinKeysRef.current.has(key)) return;
    if (isTrade && result.pnl_pct >= 12) {
      firedCutinKeysRef.current.add(key);
      setCutin({
        id: ++cutinIdRef.current,
        label: `CRITICAL EXIT ${signedPct(result.pnl_pct)}`,
        sub: result.action === "AUTO_SELL" ? "자동 익절" : "대박 익절",
        tone: "hot",
      });
    } else if (
      isPass &&
      result.tone === "good" &&
      result.worst_return_pct <= -10
    ) {
      firedCutinKeysRef.current.add(key);
      setCutin({
        id: ++cutinIdRef.current,
        label: "CLUTCH DODGE",
        sub: `최악 ${signedPct(result.worst_return_pct)} 회피`,
        tone: "cool",
      });
    }
  }, []);

  // 폴링·결정·수동 진행이 같은 응답 처리 로직을 공유한다.
  const applyView = useCallback(
    (res: ViewResponse) => {
      if (res.new_bars.length > 0) {
        setBars((previous) => [...previous, ...res.new_bars]);
      }
      if (res.result) setMarkers(buildResultMarkers(res.result));
      maybeFireResultCutin(res.result);
      if (res.game) setGameSession(res.game);
      setPaused(res.paused);
      setView(res);
      setPhase(res.status);
    },
    [maybeFireResultCutin, setGameSession],
  );

  // 진행 상태만 종료하고 자산·일수·게임 세션은 유지한다(이어하기 가능).
  const goHome = useCallback(() => {
    setRecovery(null);
    setPaused(false);
    setRound(null);
    setView(null);
    setBars([]);
    setMarkers([]);
    setFinishStep("chart");
    setError(null);
    setBusy(false);
    setShutterOutcome("cancel");
    setPhase("idle");
    setStreamCount(0);
    setFx(null);
    setCapitalDelta(null);
  }, []);

  // 브라우저 뒤로가기·ESC·상단 뒤로 버튼이 같은 경로 상태를 공유한다.
  const openLeaderboard = useCallback(() => {
    if (activePage === "leaderboard") return;
    window.history.pushState({ timingDrillPage: "leaderboard" }, "", "/leaderboard");
    setActivePage("leaderboard");
  }, [activePage]);

  const closeLeaderboard = useCallback(() => {
    if (activePage !== "leaderboard") return;
    if (window.history.state?.timingDrillPage === "leaderboard") {
      window.history.back();
    } else {
      // 직접 /leaderboard로 들어온 경우에는 사이트 밖으로 나가지 않고 게임으로 돌아간다.
      window.history.replaceState({}, "", "/");
      setActivePage("game");
    }
  }, [activePage]);

  // 리플레이도 순위표와 같은 방식으로 별도 URL을 갖는다.
  const openReplay = useCallback(() => {
    if (activePage === "replay") return;
    window.history.pushState({ timingDrillPage: "replay" }, "", "/replay");
    setActivePage("replay");
  }, [activePage]);

  const closeReplay = useCallback(() => {
    if (activePage !== "replay") return;
    if (window.history.state?.timingDrillPage === "replay") {
      window.history.back();
    } else {
      window.history.replaceState({}, "", "/");
      setActivePage("game");
    }
  }, [activePage]);

  const openPlayerStats = useCallback((nickname: string) => {
    const clean = nickname.trim() || "아무개";
    window.history.pushState(
      { timingDrillPage: "player" },
      "",
      `/player/${encodeURIComponent(clean)}`,
    );
    setPlayerNickname(clean);
    setActivePage("player");
  }, []);

  const closePlayerStats = useCallback(() => {
    if (activePage !== "player") return;
    if (window.history.state?.timingDrillPage === "player") {
      window.history.back();
    } else {
      window.history.replaceState({}, "", "/");
      setActivePage("game");
    }
  }, [activePage]);

  useEffect(() => {
    const onPopState = () => {
      const path = window.location.pathname;
      const nickname = readPlayerNickname();
      if (nickname) {
        setPlayerNickname(nickname);
        setActivePage("player");
      } else if (path.startsWith("/leaderboard")) {
        setActivePage("leaderboard");
      } else if (path === "/replay") {
        setActivePage("replay");
      } else {
        setActivePage("game");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (activePage === "game") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (activePage === "player") closePlayerStats();
      else if (activePage === "replay") closeReplay();
      else closeLeaderboard();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePage, closeLeaderboard, closePlayerStats, closeReplay]);

  const benchmarkOf = useCallback(
    (years: ChallengeYears): BenchmarkInfo =>
      benchmarks.find((item) => item.years === years) ?? FALLBACK_BENCHMARKS[years],
    [benchmarks],
  );

  const launchRound = useCallback(
    async (session: GameSession | null, nextCapital: number) => {
      setShutterOutcome("success");
      setPhase("loading");
      setError(null);
      setRecovery(null);
      setPaused(false);
      setRound(null);
      setView(null);
      setBars([]);
      setMarkers([]);
      setRevealView("full");
      setFinishStep("chart");
      setStreamCount(0);
      setFx(null);
      try {
        const created = await createRound("1d", nextCapital, selectedMode, session?.game_token);
        if (created.game) {
          setGameSession(created.game);
          setCapitalKrw(created.game.capital_krw);
          setCumulativeDays(created.game.cumulative_days);
        }
        setRound(created);
        // 최근 날짜가 뽑힌 라운드는 서버가 즉시 자동 매도했으므로 기다리지 않고 해답을 보여준다.
        if (created.result) {
          setBars(created.result.reveal_bars);
          setMarkers(buildResultMarkers(created.result));
          setView({
            status: "revealed",
            new_bars: [],
            current_price: created.result.exit_fill_price ?? created.result.exit_price,
            current_time: created.result.identity?.decision_time ?? "지금",
            elapsed_bars: created.result.holding_bars,
            remaining_bars: 0,
            entry_price: created.result.entry_price,
            paused: false,
            result: created.result,
            game: created.game ?? null,
          });
          setShutterOutcome("success");
          setPhase("revealed");
          return;
        }
        setBars(created.context_bars);
        setShutterOutcome("success");
        setPhase("playing");
      } catch (err) {
        if (isSessionExpired(err)) {
          setRecovery("session-expired");
          setError(null);
        } else {
          retryRef.current = () => void launchRound(session, nextCapital);
          setError(messageOf(err));
        }
        setShutterOutcome("cancel");
        setPhase("idle");
      }
    },
    [selectedMode, setCapitalKrw, setCumulativeDays, setGameSession],
  );

  const startRound = useCallback(
    async (nextCapital?: number) => {
      await launchRound(gameSession, nextCapital ?? capitalKrw);
    },
    [capitalKrw, gameSession, launchRound],
  );

  const startNewGame = useCallback(async () => {
    setShutterOutcome("success");
    setPhase("loading");
    setError(null);
    try {
      const session = await startGame(selectedYears, selectedMode, await getClientId());
      settledRoundsRef.current.clear();
      recordingRef.current.clear();
      setHistory([]);
      setRecord(null);
      setRecordError(null);
      setCapitalDelta(null);
      setFinishStep("chart");
      setGameSession(session);
      setCapitalKrw(session.initial_capital_krw);
      setCumulativeDays(0);
      await launchRound(session, session.initial_capital_krw);
    } catch (err) {
      retryRef.current = () => void startNewGame();
      setError(messageOf(err));
      setShutterOutcome("cancel");
      setPhase("idle");
    }
  }, [launchRound, selectedMode, selectedYears, setCapitalKrw, setCumulativeDays, setGameSession, setHistory]);

  useEffect(() => {
    let cancelled = false;
    void fetchBenchmarks()
      .then((res) => {
        if (!cancelled && res.items.length > 0) setBenchmarks(res.items);
      })
      .catch(() => {
        // 조회 실패 시 기간별 추정치를 그대로 사용해 승패 판정은 가능하게 둔다.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== "playing" && phase !== "long") return;
    if (recovery !== null) return;
    // 순위표·리플레이를 보는 동안에는 백그라운드 폴링을 멈춘다.
    if (activePage !== "game") return;
    // 일시정지 중에는 서버 시계가 멈춰 있으므로 요청하지 않는다. 재개 시 이 이펙트가 다시 돈다.
    if (paused) return;
    // 수동 모드는 서버 시계가 봉을 밀어주지 않으므로 폴링하지 않는다.
    if (round?.mode === "manual") return;
    const roundId = round?.round_id;
    if (!roundId) return;

    let cancelled = false;
    let stopped = false;
    let inFlight = false;
    let failures = 0;
    let timer = 0;

    const schedule = (delay: number) => {
      if (!cancelled && !stopped) timer = window.setTimeout(tick, delay);
    };

    const tick = () => {
      if (cancelled || stopped) return;
      // 탭이 보이지 않으면 요청하지 않는다. 돌아오면 1초 뒤 재개한다.
      if (document.visibilityState !== "visible") {
        schedule(1000);
        return;
      }
      if (inFlight) {
        schedule(250);
        return;
      }
      inFlight = true;
      const seq = decisionSeqRef.current;
      void viewRound(roundId)
        .then((res) => {
          if (cancelled || stopped || decisionSeqRef.current !== seq) return;
          failures = 0;
          setError((current) => (current === POLL_ERROR ? null : current));
          applyView(res);
        })
        .catch((err: unknown) => {
          if (cancelled || stopped || decisionSeqRef.current !== seq) return;
          if (isRoundLost(err)) {
            stopped = true;
            setRecovery("round-lost");
            setError(null);
            return;
          }
          if (isSessionExpired(err)) {
            stopped = true;
            setRecovery("session-expired");
            setError(null);
            return;
          }
          if (isRoundAlreadyEnded(err)) {
            // 종료 라운드에 대한 오래된 폴링이면 한 번 동기화한다.
            void viewRound(roundId)
              .then((res) => {
                if (!cancelled && !stopped) applyView(res);
              })
              .catch(() => {
                failures += 1;
                if (failures === 4) setError(POLL_ERROR);
              });
            return;
          }
          // 일시적 실패는 백오프하며 계속 폴링한다.
          failures += 1;
          if (failures === 4) {
            setError(POLL_ERROR);
            retryRef.current = () => {
              failures = 0;
              setError(null);
              schedule(0);
            };
          }
        })
        .finally(() => {
          inFlight = false;
          schedule(Math.min(250 * 2 ** Math.min(failures, 4), 4000));
        });
    };

    schedule(0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase, recovery, paused, round?.round_id, round?.mode, activePage, applyView]);

  const result = view?.result ?? null;
  const resultKey = result ? `${round?.round_id ?? ""}:${result.exit_time}:${result.action}` : null;

  // 해답 공개 끝무렵 차트 카드 마이크로 반동·글리치·빛 스침을 동기화한다(차트 위 스탬프는 띄우지 않음).
  const handleVerdictImpact = useCallback((tone: Tone) => {
    const card = chartCardRef.current;
    if (!card || prefersReducedMotion()) return;
    gsap.fromTo(
      card,
      { y: 0 },
      { y: 3, duration: 0.075, yoyo: true, repeat: 1, ease: "power2.out", clearProps: "transform" },
    );
    if (glitchTimerRef.current !== null) {
      window.clearTimeout(glitchTimerRef.current);
      glitchTimerRef.current = null;
    }
    if (sheenTimerRef.current !== null) {
      window.clearTimeout(sheenTimerRef.current);
      sheenTimerRef.current = null;
    }
    card.classList.remove("fx-glitch", "fx-sheen");
    if (tone === "miss") {
      void card.offsetWidth;
      card.classList.add("fx-glitch");
      glitchTimerRef.current = window.setTimeout(() => {
        card.classList.remove("fx-glitch");
        glitchTimerRef.current = null;
      }, 190);
    } else if (tone === "good") {
      void card.offsetWidth;
      card.classList.add("fx-sheen");
      sheenTimerRef.current = window.setTimeout(() => {
        card.classList.remove("fx-sheen");
        sheenTimerRef.current = null;
      }, 750);
    }
  }, []);

  // 해답 공개: 미래 봉을 한 번에 붓지 않고 0.65초 동안 시간을 감아 보여준다.
  useEffect(() => {
    if (!result || !resultKey) return;
    playSfx("reveal");
    const total = result.future_bars.length;
    if (total === 0 || prefersReducedMotion()) {
      setStreamCount(total);
      if (!prefersReducedMotion()) {
        playSfx("stamp");
        handleVerdictImpact(result.tone);
      }
      return;
    }
    setStreamCount(0);
    const impactTimer = window.setTimeout(() => {
      playSfx("stamp");
      handleVerdictImpact(result.tone);
    }, 600);
    const proxy = { count: 0 };
    const tween = gsap.to(proxy, {
      count: total,
      duration: 0.65,
      ease: "power2.inOut",
      onUpdate: () => setStreamCount(Math.floor(proxy.count)),
      onComplete: () => setStreamCount(total),
    });
    return () => {
      tween.kill();
      window.clearTimeout(impactTimer);
    };
  }, [result, resultKey, handleVerdictImpact]);

  useEffect(() => {
    if (!result || !round || settledRoundsRef.current.has(round.round_id)) return;
    settledRoundsRef.current.add(round.round_id);
    // 플레이 없이 자동 청산된 라운드(구버전 분석기 응답)는 손익·일수에 반영하지 않는다.
    if (result.instant) return;
    // 타임라인 리플레이는 서버가 아닌 브라우저에만 저장한다.
    setReplays((previous) => appendReplay(previous, buildReplayRecord(round.round_id, result)));
    const game = view?.game;
    const capitalAfter = game ? game.capital_krw : Math.max(0, capitalKrw + result.pnl_krw);
    const daysAfter = game ? game.cumulative_days : cumulativeDays + (result.game_days || 1);
    if (game) {
      // 서버가 서명한 상태가 기준. 클라이언트 계산과 어긋나도 토큰 값을 따른다.
      setGameSession(game);
      setCapitalKrw(game.capital_krw);
      setCumulativeDays(game.cumulative_days);
    } else {
      // 구버전 분석기 폴백.
      setCapitalKrw((previous) => Math.max(0, previous + result.pnl_krw));
      setCumulativeDays((previous) => previous + (result.game_days || 1));
    }
    setHistory((previous) => [
      ...previous,
      {
        gameId: game?.game_id ?? gameSession?.game_id ?? "",
        roundId: round.round_id,
        action: result.action,
        pnlPct: result.pnl_pct,
        pnlKrw: result.pnl_krw,
        holdingBars: result.holding_bars,
        gameDays: result.game_days,
        capitalAfter,
        cumulativeDaysAfter: daysAfter,
      },
    ]);
    if (result.pnl_krw !== 0) {
      setCapitalDelta({ id: ++deltaIdRef.current, amount: result.pnl_krw });
    }
  }, [result, round, view?.game, gameSession?.game_id, capitalKrw, cumulativeDays, setCapitalKrw, setCumulativeDays, setGameSession, setHistory, setReplays]);

  const saveRecordNow = useCallback(
    async (token: string, name: string) => {
      setRecordBusy(true);
      setRecordError(null);
      try {
        const saved = await saveRecord(token, name);
        setRecord(saved);
        setNickname(name.trim() || "아무개");
      } catch (err) {
        setRecordError(messageOf(err));
      } finally {
        setRecordBusy(false);
      }
    },
    [setNickname],
  );

  // 완주 즉시 자동 기록 (닉네임 미입력 시 '아무개'). 새로고침 후에도 한 번만 저장한다.
  useEffect(() => {
    if (!gameSession) return;
    if (cumulativeDays < gameSession.target_days) return;
    if (recordingRef.current.has(gameSession.game_id)) return;
    recordingRef.current.add(gameSession.game_id);
    void saveRecordNow(gameSession.game_token, nickname);
  }, [cumulativeDays, gameSession, nickname, saveRecordNow]);

  const handleDecide = async (action: UserAction) => {
    if (!round || busy || paused) return;
    const seq = ++decisionSeqRef.current;
    setBusy(true);
    setError(null);

    // 연출은 응답을 기다리지 않는다. 클릭 즉시 소리·카메라 펀치·타격 파티클이 터진다.
    playSfx(action === "BUY" ? "buy" : action === "SELL" ? "sell" : "pass");
    if (rootRef.current && !prefersReducedMotion()) {
      gsap.fromTo(
        rootRef.current,
        { scale: 1.012 },
        { scale: 1, duration: 0.26, ease: "power2.out", clearProps: "transform" },
      );
    }
    const lastBar = bars[bars.length - 1];
    const point = lastBar
      ? chartBridgeRef.current?.getPoint(
          lastBar.time,
          action === "PASS" ? (view?.current_price ?? lastBar.close) : lastBar.close,
        ) ?? null
      : null;
    if (point) {
      const liveEntry = view?.entry_price ?? round.decision_price;
      const liveCurrent = view?.current_price ?? lastBar?.close ?? null;
      const livePct =
        action === "SELL" && liveEntry > 0 && liveCurrent !== null
          ? ((liveCurrent - liveEntry) / liveEntry) * 100
          : null;
      const label =
        action === "BUY"
          ? "BUY"
          : action === "PASS"
            ? "PASS"
            : livePct !== null
              ? `SELL ${signedPct(livePct)}`
              : "SELL";
      const fxTone =
        action === "SELL" && livePct !== null
          ? livePct > 0
            ? "up"
            : livePct < 0
              ? "down"
              : "neutral"
          : "neutral";
      setFx({
        id: ++fxIdRef.current,
        type: action === "BUY" ? "buy" : action === "SELL" ? "sell" : "pass",
        point,
        label,
        tone: fxTone,
        intensity: action === "SELL" && livePct !== null && livePct >= 12 ? "critical" : "normal",
      });
    }
    try {
      const res = await decide(round.round_id, action);
      if (res.new_bars.length > 0) {
        setBars((previous) => [...previous, ...res.new_bars]);
      }
      if (action === "BUY" && res.status === "long") {
        const entryBar = res.new_bars[res.new_bars.length - 1] ?? bars[bars.length - 1];
        if (entryBar) {
          setMarkers((previous) => [
            ...previous,
            {
              time: entryBar.time as UTCTimestamp,
              position: "belowBar",
              shape: "arrowUp",
              color: "#3182f6",
              text: "매수",
              size: 2,
            },
          ]);
        }
      }
      if (res.result) setMarkers(buildResultMarkers(res.result));
      if (decisionSeqRef.current !== seq) return;
      // 하드코어 임팩트가 필요한 세 지점에서만 컷인을 발사한다.
      maybeFireResultCutin(res.result);
      if (res.game) setGameSession(res.game);
      setPaused(res.paused);
      setView(res);
      // 매수는 "long"을 유지해야 봉이 계속 흐르고 매도 버튼이 활성화된다.
      setPhase(res.status);
    } catch (err) {
      if (isRoundLost(err)) {
        setRecovery("round-lost");
        setError(null);
      } else if (isSessionExpired(err)) {
        setRecovery("session-expired");
        setError(null);
      } else if (isRoundAlreadyEnded(err)) {
        // 서버가 이미 종료한 라운드면 최신 상태를 한 번 받아 화면을 맞춘다.
        void viewRound(round.round_id)
          .then((res) => applyView(res))
          .catch(() => {
            retryRef.current = () => void handleDecide(action);
            setError(messageOf(err));
          });
      } else {
        // 라운드를 버리지 않고 실패한 결정만 다시 시도할 수 있게 한다.
        retryRef.current = () => void handleDecide(action);
        setError(messageOf(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAdvance = async () => {
    if (!round || round.mode !== "manual" || busy) return;
    const seq = decisionSeqRef.current;
    setBusy(true);
    setError(null);
    try {
      const res = await advanceRound(round.round_id);
      if (decisionSeqRef.current !== seq) return;
      if (res.new_bars.length > 0) {
        setBars((previous) => [...previous, ...res.new_bars]);
      }
      if (res.result) setMarkers(buildResultMarkers(res.result));
      if (res.game) setGameSession(res.game);
      setPaused(res.paused);
      setView(res);
      setPhase(res.status);
    } catch (err) {
      if (isRoundLost(err)) {
        setRecovery("round-lost");
        setError(null);
      } else if (isSessionExpired(err)) {
        setRecovery("session-expired");
        setError(null);
      } else if (isRoundAlreadyEnded(err)) {
        void viewRound(round.round_id)
          .then((res) => applyView(res))
          .catch(() => {
            retryRef.current = () => void handleAdvance();
            setError(messageOf(err));
          });
      } else {
        retryRef.current = () => void handleAdvance();
        setError(messageOf(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = useCallback(async () => {
    if (!round || busy || pauseBusy || recovery !== null) return;
    if (round.mode === "manual" || phase === "revealed") return;
    const next = !paused;
    setPauseBusy(true);
    setError(null);
    try {
      const res = await setRoundPaused(round.round_id, next);
      applyView(res);
    } catch (err) {
      if (isRoundLost(err)) {
        setRecovery("round-lost");
        setError(null);
      } else if (isSessionExpired(err)) {
        setRecovery("session-expired");
        setError(null);
      } else {
        retryRef.current = () => void handleTogglePause();
        setError(messageOf(err));
      }
    } finally {
      setPauseBusy(false);
    }
  }, [applyView, busy, pauseBusy, phase, paused, recovery, round]);

  // 자동 진행 라운드 중 순위표·리플레이·통계 화면으로 이동하면 라운드를 일시정지해 강제 종료를 막는다.
  useEffect(() => {
    if (activePage !== "leaderboard" && activePage !== "replay" && activePage !== "player") {
      awayPauseRef.current = false;
      return;
    }
    if (
      awayPauseRef.current ||
      !round ||
      busy ||
      pauseBusy ||
      paused ||
      recovery !== null ||
      round.mode === "manual" ||
      (phase !== "playing" && phase !== "long")
    ) {
      return;
    }
    awayPauseRef.current = true;
    void setRoundPaused(round.round_id, true)
      .then((res) => applyView(res))
      .catch(() => {
        // 다른 화면 진입 자체는 실패하지 않게 하고, 복귀 후 폴링으로 상태를 맞춘다.
      });
  }, [activePage, applyView, busy, pauseBusy, phase, paused, recovery, round]);

  const handlePatchNickname = async (name: string) => {
    if (!record || !gameSession) return;
    setRecordBusy(true);
    setRecordError(null);
    try {
      const updated = await updateNickname(record.record.game_id, gameSession.game_token, name);
      setRecord(updated);
      setNickname(name.trim() || "아무개");
    } catch (err) {
      setRecordError(messageOf(err));
    } finally {
      setRecordBusy(false);
    }
  };

  const currentTime = view?.current_time ?? "지금";
  // 서버가 52주 값을 주기 전(구버전 과도기)에는 게이지를 숨긴다.
  const week52Low = view?.week52_low ?? round?.week52_low ?? null;
  const week52High = view?.week52_high ?? round?.week52_high ?? null;
  const week52Current = view?.current_price ?? round?.decision_price ?? null;
  const holding = phase === "long";
  const revealed = phase === "revealed";

  const years = gameSession?.challenge_years ?? selectedYears;
  const totalTargetDays = gameSession?.target_days ?? targetDays(years);
  const benchmark = benchmarkOf(years);
  const totalReturnPct = ((capitalKrw - INITIAL_CAPITAL_KRW) / INITIAL_CAPITAL_KRW) * 100;
  const returnTone = totalReturnPct > 0 ? "up" : totalReturnPct < 0 ? "down" : "";
  const slippagePct = round?.slippage_pct ?? 0.5;
  const gameOver = cumulativeDays >= totalTargetDays;
  const showFinishFlow =
    !!round && phase !== "idle" && phase !== "loading" && gameOver && revealed && !!result;
  const isFinishResultStep = showFinishFlow && finishStep === "result";
  const finishStepPillRef = useSlidingIndicator(finishStepsRef, "button.active", [
    showFinishFlow,
    finishStep,
  ]);
  const inProgress = !!gameSession && cumulativeDays > 0 && !gameOver;
  const leaderboardGameId = record?.record.game_id ?? gameSession?.game_id ?? null;

  const capitalValueRef = useOdometer(capitalKrw, krw);
  const returnValueRef = useOdometer(totalReturnPct, signedPct);
  const identity = revealed ? result?.identity ?? null : null;
  const symbolRef = useScrambleText(identity?.symbol ?? "???", revealed && !!identity);
  const decisionTimeRef = useScrambleText(
    identity?.decision_time ?? currentTime,
    revealed && !!identity,
  );

  // 최초 마운트 시 헤더 타이틀 마스크 리빌.
  useGSAP(
    () => {
      if (!rootRef.current || prefersReducedMotion()) return;
      const heading = rootRef.current.querySelector(".page-header .title-mask h1");
      const intro = rootRef.current.querySelector(".page-intro");
      if (heading) {
        gsap.fromTo(
          heading,
          { yPercent: 108, opacity: 0 },
          {
            yPercent: 0,
            opacity: 1,
            duration: 0.65,
            ease: EASE.slide,
            clearProps: "transform,opacity",
          },
        );
      }
      if (intro) {
        gsap.fromTo(
          intro,
          { y: 10, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.52, delay: 0.12, ease: "power3.out", clearProps: "transform,opacity" },
        );
      }
    },
    { scope: rootRef },
  );

  // 로비 브리핑: 마스크 슬라이드업 + 선택지 스태거 등장.
  useGSAP(
    () => {
      if (phase !== "idle" || !lobbyRef.current || prefersReducedMotion()) return;
      gsap.fromTo(
        lobbyRef.current.querySelectorAll(".lobby-anim"),
        { y: 26, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.62, stagger: 0.055, ease: "expo.out" },
      );
    },
    { dependencies: [phase, activePage], revertOnUpdate: true },
  );

  useGSAP(
    () => {
      if (phase !== "idle" || !lobbyRef.current || prefersReducedMotion()) return;
      gsap.fromTo(
        lobbyRef.current.querySelectorAll(".year-option.selected strong, .mode-option.selected strong"),
        { scale: 0.88 },
        { scale: 1, duration: 0.28, ease: "back.out(2.4)", stagger: 0.02, clearProps: "transform" },
      );
    },
    { dependencies: [phase, activePage, selectedYears, selectedMode], revertOnUpdate: true },
  );

  // 해답 공개 시 시장 뱃지 3D 플립 + 종목명 마스크 와이프 리빌.
  useGSAP(
    () => {
      if (!revealed || !identity || prefersReducedMotion()) return;
      if (marketBadgeRef.current) {
        gsap.fromTo(
          marketBadgeRef.current,
          { rotationX: 90, opacity: 0, transformPerspective: 420 },
          {
            rotationX: 0,
            opacity: 1,
            duration: 0.46,
            ease: "back.out(1.8)",
            clearProps: "transform,opacity",
          },
        );
      }
      if (stockNameRef.current) {
        gsap.fromTo(
          stockNameRef.current,
          { clipPath: "inset(0 100% 0 0)", opacity: 0, x: -8 },
          {
            clipPath: "inset(0 0% 0 0)",
            opacity: 1,
            x: 0,
            duration: 0.44,
            ease: EASE.slide,
            clearProps: "clipPath,transform,opacity",
          },
        );
      }
    },
    { dependencies: [revealed, identity], revertOnUpdate: true },
  );

  // 정산 시 상단 계좌 숫자 옆으로 플로팅 델타 뱃지를 띄웠다가 사라지게 한다.
  useEffect(() => {
    if (!capitalDelta) return;
    if (prefersReducedMotion()) {
      const timer = window.setTimeout(() => setCapitalDelta(null), 1100);
      return () => window.clearTimeout(timer);
    }
    const el = deltaRef.current;
    if (!el) return;
    const timeline = gsap.timeline({ onComplete: () => setCapitalDelta(null) });
    timeline
      .fromTo(
        el,
        { y: 6, opacity: 0, scale: 0.85 },
        { y: -10, opacity: 1, scale: 1, duration: 0.26, ease: EASE.slam },
      )
      .to(el, {
        y: -24,
        opacity: 0,
        duration: 0.5,
        delay: 0.9,
        ease: "power2.in",
      });
    return () => {
      timeline.kill();
    };
  }, [capitalDelta]);

  // 셔터가 열릴 때 차트 카드가 초점이 잡히며 열리는 줌 리빌.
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

  useEffect(() => {
    return () => {
      if (glitchTimerRef.current !== null) window.clearTimeout(glitchTimerRef.current);
      if (sheenTimerRef.current !== null) window.clearTimeout(sheenTimerRef.current);
      chartCardRef.current?.classList.remove("fx-glitch", "fx-sheen");
    };
  }, [round?.round_id]);

  // 새 봉이 열릴 때마다 아주 낮은 볼륨의 박자음을 준다.
  useEffect(() => {
    const time = view?.current_time;
    if (!time || time === lastBeatRef.current) return;
    lastBeatRef.current = time;
    setBeatKey((value) => value + 1);
    if ((phase === "playing" || phase === "long") && !paused && recovery === null) {
      playSfx("beat");
    }
  }, [view?.current_time, phase, paused, recovery]);

  // 완주 결과가 실제로 공개된 순간에만 컷인과 결과 탭 펄스를 띄운다.
  // 새로고침 후 누적 일수가 이미 목표에 도달해 있어도(대기 화면) 축하 연출은 나오지 않는다.
  useEffect(() => {
    if (!showFinishFlow) {
      wasGameOverRef.current = false;
      setFinishStep("chart");
      tierSfxPlayedRef.current = false;
      return;
    }
    if (wasGameOverRef.current) return;
    wasGameOverRef.current = true;
    setCutin({
      id: ++cutinIdRef.current,
      label: "CHALLENGE COMPLETE",
      sub: "완주 결과를 확인해 보세요",
      tone: "win",
    });
    const resultTab = finishStepsRef.current?.querySelector<HTMLElement>("button:last-child");
    if (resultTab && !prefersReducedMotion()) {
      gsap.fromTo(
        resultTab,
        { scale: 1 },
        { scale: 1.14, duration: 0.2, yoyo: true, repeat: 2, ease: "power2.out", clearProps: "transform" },
      );
    }
  }, [showFinishFlow]);

  // 완주 결과 스텝에 처음 진입할 때만 티어 승급 임팩트를 울린다.
  useEffect(() => {
    if (isFinishResultStep && !tierSfxPlayedRef.current) {
      tierSfxPlayedRef.current = true;
      playSfx("tier");
    }
  }, [isFinishResultStep]);

  // 아케이드 키보드: B/Space 매수·매도, P 패스, → 수동 진행, Enter 다음 라운드, K 일시정지.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        activePage !== "game" ||
        feedbackOpen
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "BUTTON", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      const playable =
        (phase === "playing" || phase === "long") &&
        !busy &&
        !paused &&
        recovery === null &&
        !!round;
      if (key === "b" || event.code === "Space") {
        if (!playable) return;
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, phase === "long" ? "sell" : "buy");
        void handleDecide(phase === "long" ? "SELL" : "BUY");
      } else if (key === "p") {
        if (!playable || phase === "long") return;
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "pass");
        void handleDecide("PASS");
      } else if (event.key === "ArrowRight") {
        if (!playable || round?.mode !== "manual") return;
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "advance");
        void handleAdvance();
      } else if (event.key === "Enter") {
        if (!revealed || !result) return;
        if (gameOver) {
          if (finishStep !== "chart") return;
          event.preventDefault();
          triggerHotkeyFeedback(rootRef.current, "next");
          setFinishStep("result");
          return;
        }
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "next");
        void startRound();
      } else if (key === "k") {
        if (
          !round ||
          busy ||
          pauseBusy ||
          recovery !== null ||
          round.mode === "manual" ||
          (phase !== "playing" && phase !== "long")
        ) {
          return;
        }
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "pause");
        void handleTogglePause();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    busy,
    finishStep,
    gameOver,
    handleAdvance,
    handleDecide,
    handleTogglePause,
    activePage,
    feedbackOpen,
    pauseBusy,
    phase,
    paused,
    recovery,
    revealed,
    result,
    round,
    startRound,
  ]);

  // 결정 직전까지의 봉을 유지하다가, 해답 공개 시 실제 날짜 축으로 바꿔 미래 봉을 흘려보낸다.
  const revealBars = result?.reveal_bars;
  const streamCut = revealBars && result ? Math.max(0, revealBars.length - result.future_bars.length) : 0;
  const isStreaming =
    revealed && !!result && !!revealBars && streamCount < result.future_bars.length;
  const displayBars = useMemo(() => {
    if (!revealed || !revealBars || revealBars.length === 0) return bars;
    return revealBars.slice(0, Math.min(revealBars.length, streamCut + 1 + streamCount));
  }, [bars, revealed, revealBars, streamCut, streamCount]);

  const shownSymbol = identity?.symbol ?? "???";
  const shownName = identity?.name ?? "종목과 날짜는 결정 후 공개해요";
  const marketLabel = identity ? MARKET_LABELS[identity.market] : "비공개";
  const labelByTime = new Map(displayBars.map((bar) => [bar.time, bar.label]));

  const entryForHud = view?.entry_price ?? result?.entry_price ?? null;
  const currentForHud = view?.current_price ?? null;
  const holdingPct =
    holding && entryForHud !== null && entryForHud !== undefined && currentForHud !== null
      ? ((currentForHud - entryForHud) / entryForHud) * 100
      : 0;
  const holdingKrw = holding ? (capitalKrw * holdingPct) / 100 : 0;
  const hudTone = holdingPct > 0 ? "up" : holdingPct < 0 ? "down" : "";
  const hudProps = {
    pnlPct: holdingPct,
    pnlKrw: holdingKrw,
    holdingBars: view?.elapsed_bars ?? 0,
    remainingBars: view?.remaining_bars ?? null,
    beatMs: MODE_BEAT_MS[round?.mode ?? selectedMode],
    paused,
  };

  // 완주 카드·처분 효과는 현재 게임의 확정 기록만 사용한다.
  const tier = record?.record.tier ?? tierOf(totalReturnPct, benchmark.return_pct, years);
  const isWin = record?.record.is_win ?? totalReturnPct > benchmark.return_pct;
  const alphaPct = record?.record.alpha_pct ?? totalReturnPct - benchmark.return_pct;
  const tradesCount = gameSession?.trades_count ?? 0;
  const winTradesCount = gameSession?.win_trades_count ?? 0;
  const winRatePct = tradesCount > 0 ? Math.round((winTradesCount / tradesCount) * 100) : 0;
  const gameId = gameSession?.game_id ?? null;
  const gameHistory = useMemo(
    () => (gameId ? history.filter((row) => row.gameId === gameId) : history),
    [gameId, history],
  );

  // 실제 매도 거래 기준 연속 익절. 관망(PASS)은 콤보를 유지하고 손절은 0으로 초기화한다.
  const currentStreak = useMemo(() => {
    let streak = 0;
    for (const row of gameHistory) {
      if (row.action === "SELL" || row.action === "AUTO_SELL") {
        streak = row.pnlPct > 0 ? streak + 1 : 0;
      }
    }
    return streak;
  }, [gameHistory]);

  useEffect(() => {
    if (currentStreak > streakView.value) {
      if (streakTimerRef.current !== null) {
        window.clearTimeout(streakTimerRef.current);
        streakTimerRef.current = null;
      }
      setStreakView({ value: currentStreak, breaking: false });
      playSfx("combo", currentStreak - 2);
    } else if (currentStreak < streakView.value && !streakView.breaking) {
      if (streakView.value >= 2) {
        setStreakView((previous) => ({ ...previous, breaking: true }));
        streakTimerRef.current = window.setTimeout(() => {
          setStreakView({ value: currentStreak, breaking: false });
          streakTimerRef.current = null;
        }, 260);
      } else {
        setStreakView({ value: currentStreak, breaking: false });
      }
    }
  }, [currentStreak, streakView.value, streakView.breaking]);

  useEffect(() => {
    if (streakView.breaking || streakView.value < 2) return;
    const badge = streakBadgeRef.current;
    if (!badge || prefersReducedMotion()) return;
    gsap.fromTo(
      badge,
      { scale: 1.45, rotation: -6 },
      { scale: 1, rotation: 0, duration: 0.42, ease: EASE.slam, clearProps: "transform" },
    );
  }, [streakView.value, streakView.breaking]);

  useEffect(
    () => () => {
      if (streakTimerRef.current !== null) window.clearTimeout(streakTimerRef.current);
    },
    [],
  );

  const handleCutinDone = useCallback((id: number) => {
    setCutin((current) => (current?.id === id ? null : current));
  }, []);

  // 자동 모드에서만 다음 봉까지의 박자를 카드 상단 2px 라인으로 체감시킨다.
  const activeMode = round?.mode ?? selectedMode;
  const showBeatCharge =
    activeMode !== "manual" &&
    !!round &&
    !revealed &&
    recovery === null &&
    !gameOver &&
    (phase === "playing" || phase === "long");
  const beatTone = holding
    ? holdingPct > 0
      ? "up"
      : holdingPct < 0
        ? "down"
        : ""
    : (view?.remaining_bars ?? 99) <= 5
      ? "urgent"
      : "";

  // 완주 2스텝 전환 시 진입 패널에 챕터감을 부여한다.
  useGSAP(
    () => {
      if (!showFinishFlow || prefersReducedMotion() || !rootRef.current) return;
      const panel = rootRef.current.querySelector<HTMLElement>(
        finishStep === "result" ? ".action-slot.is-finish-result" : ".arena-workspace",
      );
      if (!panel) return;
      gsap.fromTo(
        panel,
        { y: 12, scale: 0.985, opacity: 0 },
        {
          y: 0,
          scale: 1,
          opacity: 1,
          duration: 0.36,
          ease: "power3.out",
          clearProps: "transform,opacity",
        },
      );
    },
    { scope: rootRef, dependencies: [showFinishFlow, finishStep], revertOnUpdate: true },
  );

  const analytics = useMemo(() => buildAnalytics(gameHistory, INITIAL_CAPITAL_KRW), [gameHistory]);
  const roundsPlayed =
    record?.record.rounds_played ??
    gameSession?.rounds_played ??
    (gameHistory.length > 0 ? gameHistory.length : null);
  const shareData = useMemo<ShareCardData>(
    () => ({
      years,
      mode: gameSession?.mode ?? selectedMode,
      nickname,
      tier,
      isWin,
      totalReturnPct,
      benchmarkReturnPct: benchmark.return_pct,
      alphaPct,
      finalCapitalKrw: record?.record.final_capital_krw ?? capitalKrw,
      cumulativeDays: record?.record.cumulative_days ?? cumulativeDays,
      roundsPlayed,
      equityCurve: analytics.equityCurve,
      mddPct: analytics.mddPct,
      tradesCount,
      winRatePct,
      rank: record?.my_rank?.rank ?? null,
      totalPlayers: record?.my_rank?.total ?? null,
      percentile: record?.my_rank?.percentile ?? null,
      disposition: analytics.disposition,
      siteUrl: SHARE_SITE_URL,
    }),
    [
      years,
      gameSession?.mode,
      selectedMode,
      nickname,
      tier,
      isWin,
      totalReturnPct,
      benchmark.return_pct,
      alphaPct,
      record?.record.final_capital_krw,
      record?.record.cumulative_days,
      capitalKrw,
      cumulativeDays,
      roundsPlayed,
      analytics,
      tradesCount,
      winRatePct,
      record?.my_rank?.rank,
      record?.my_rank?.total,
      record?.my_rank?.percentile,
    ],
  );

  const urgentClose =
    holding &&
    !paused &&
    view?.remaining_bars !== null &&
    view?.remaining_bars !== undefined &&
    view.remaining_bars <= 5;
  const auraClass = holding
    ? hudTone === "up"
      ? "aura-profit"
      : hudTone === "down"
        ? "aura-loss"
        : ""
    : "";

  return (
    <main
      className={`app ${auraClass} ${urgentClose ? "aura-urgent" : ""} ${isFinishResultStep ? "is-finish-result" : ""} ${activePage === "leaderboard" || activePage === "player" ? "is-leaderboard" : ""} ${phase === "idle" && activePage === "game" ? "is-lobby" : ""}`.trim()}
      ref={rootRef}
    >
      <div className="cockpit-ambient" aria-hidden="true">
        <div className="cockpit-spotlight" ref={spotlightRef} />
        <div className="cockpit-scanline" />
      </div>
      <div className="app-shell">
      {activePage === "replay" ? (
        <ReplayPage records={replays} onBack={closeReplay} />
      ) : activePage === "leaderboard" ? (
        <LeaderboardPage
          initialYears={years}
          gameId={leaderboardGameId}
          myNickname={nickname}
          onBack={closeLeaderboard}
          onPlayerStats={openPlayerStats}
        />
      ) : activePage === "player" ? (
        <PlayerStatsPage
          nickname={playerNickname}
          myNickname={nickname}
          onBack={closePlayerStats}
          onNavigate={openPlayerStats}
        />
      ) : (
        <>
      <header className="page-header">
        <div className="title-mask">
          <h1>타이밍 드릴</h1>
        </div>
        <div className="header-actions">
          <p className="page-intro">
            전 세계 증시에서 랜덤 종목과 시점을 뽑아요. 기간을 골라 챌린지를 완주하고, 닉네임으로 순위에 도전해 보세요.
          </p>
          <button
            type="button"
            className={`sound-toggle ${soundOn ? "on" : ""}`}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              if (next) playSfx("click");
            }}
            aria-label={soundOn ? "효과음 끄기" : "효과음 켜기"}
            aria-pressed={soundOn}
            title={soundOn ? "효과음 끄기" : "효과음 켜기"}
          >
            {soundOn ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
          </button>
          <ThemeToggle />
          <button
            type="button"
            className="action-button secondary lb-open"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={openLeaderboard}
          >
            순위표
          </button>
          <button
            type="button"
            className="action-button secondary replay-open"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={openReplay}
          >
            리플레이
          </button>
          <button
            type="button"
            className="action-button secondary feedback-open"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={() => setFeedbackOpen(true)}
          >
            피드백
          </button>
          {(phase === "playing" || phase === "long" || phase === "revealed" || recovery) && (
            <button
              type="button"
              className="action-button secondary header-home"
              onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
              onClick={goHome}
            >
              처음으로
            </button>
          )}
        </div>
      </header>

      <section className="account-bar" aria-label="누적 계좌">
        <span className="account-label">내 자산</span>
        <span className="account-value-wrap">
          <strong className="account-value" ref={capitalValueRef}>
            {krw(capitalKrw)}
          </strong>
          {capitalDelta && (
            <span
              key={capitalDelta.id}
              ref={deltaRef}
              className={`account-delta ${capitalDelta.amount > 0 ? "up" : "down"}`}
              aria-hidden="true"
            >
              {capitalDelta.amount > 0 ? "+" : ""}
              {krw(capitalDelta.amount)}
            </span>
          )}
          {streakView.value >= 2 && (
            <span
              ref={streakBadgeRef}
              className={`streak-badge ${streakView.breaking ? "is-breaking" : ""} ${streakView.value >= 5 ? "hot" : ""}`.trim()}
              aria-label={`${streakView.value}연속 익절`}
            >
              {streakView.value >= 5 ? "5+ ON FIRE" : `${streakView.value} STREAK`}
            </span>
          )}
        </span>
        <span className={`account-return ${returnTone}`}>
          누적 <span ref={returnValueRef}>{signedPct(totalReturnPct)}</span>
        </span>
        <span className="account-days">
          누적 <strong>{cumulativeDays.toLocaleString("ko-KR")}일</strong>
          <span className="account-days-total">
            {" "}
            / 약 {years}년({totalTargetDays.toLocaleString("ko-KR")}일)
          </span>
        </span>
      </section>
      <div
        className="game-progress"
        role="progressbar"
        aria-label={`${years}년 챌린지 진행률`}
        aria-valuenow={cumulativeDays}
        aria-valuemin={0}
        aria-valuemax={totalTargetDays}
      >
        <div
          className={`game-progress-fill ${cumulativeDays > 0 ? "is-active" : ""}`.trim()}
          style={{ width: `${Math.min(100, (cumulativeDays / totalTargetDays) * 100)}%` }}
        />
      </div>

      {recovery ? (
        <section className="recovery-card" role="alert">
          <h2>
            {recovery === "round-lost" ? "진행하던 라운드 연결이 끊어졌어요" : "게임 세션이 만료됐어요"}
          </h2>
          <p>
            {recovery === "round-lost"
              ? "지금까지 쌓은 자산과 누적 일수는 그대로 유지돼요. 이어서 새 라운드를 시작할게요."
              : "보안을 위해 새 챌린지를 시작해 주세요. 순위표는 그대로 남아 있어요."}
          </p>
          <div className="recovery-actions">
            <button
              type="button"
              className="action-button primary"
              onClick={() => {
                if (recovery === "round-lost") void startRound();
                else void startNewGame();
              }}
            >
              {recovery === "round-lost" ? "새 라운드 시작하기" : "새 챌린지 시작하기"}
            </button>
            <button type="button" className="action-button secondary" onClick={goHome}>
              처음으로
            </button>
          </div>
        </section>
      ) : (
        <>
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setError(null);
              retryRef.current();
            }}
          >
            다시 시도하기
          </button>
        </div>
      )}

      {phase === "idle" && (
        <section className="start-card" ref={lobbyRef}>
          <div className="lobby-brief">
            <div className="lobby-anim title-mask">
              <h2>어떤 챌린지를 도전할까요?</h2>
            </div>
            <p className="lobby-anim">
              연 250거래일 기준으로 기간을 골라요. 누적 거래일을 채우면 S&P 500 같은 기간 상승률과
              비교해 승패와 <strong>티어</strong>가 정해지고, 닉네임으로 순위표에 남아요. 로그인은 필요 없어요.
              실제 주문은 나가지 않아요.
            </p>
            <div className="lobby-metrics lobby-anim">
              <span className="lobby-metric">
                <small>목표 수익률</small>
                <strong>{signedPct(benchmarkOf(selectedYears).return_pct)}</strong>
              </span>
              <span className="lobby-metric">
                <small>목표 거래일</small>
                <strong>{targetDays(selectedYears).toLocaleString("ko-KR")}일</strong>
              </span>
              <span className="lobby-metric">
                <small>비교 지수</small>
                <strong>{benchmarkOf(selectedYears).symbol}</strong>
              </span>
            </div>
            <div className="lobby-shortcuts lobby-anim" aria-label="키보드 단축키">
              <span><kbd>B</kbd> 매수·매도</span>
              <span><kbd>P</kbd> 패스</span>
              <span><kbd>K</kbd> 일시정지</span>
              <span><kbd>→</kbd> 다음 봉</span>
            </div>
          </div>
          <div className="lobby-console">
            <div className="lobby-options">
              {/* 1차 선택: 게임 스케일을 정하는 기간 카드 */}
              <section className="lobby-group lobby-group-period">
                <div className="lobby-group-head">
                  <h3>챌린지 기간</h3>
                  <span className="lobby-group-note">
                    목표 {targetDays(selectedYears).toLocaleString("ko-KR")}일 · S&P{" "}
                    {signedPct(benchmarkOf(selectedYears).return_pct)}
                  </span>
                </div>
                <div
                  className="years-select lobby-anim"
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
                        setSelectedYears(option.value);
                        playSfx("tick");
                      }}
                    >
                      <strong>{option.label}</strong>
                      <span>{option.caption}</span>
                    </button>
                  ))}
                </div>
              </section>

              {/* 2차 선택: 플레이 템포를 정하는 세그먼트 트랙 */}
              <section className="lobby-group lobby-group-speed">
                <div className="lobby-group-head">
                  <h3>진행 속도</h3>
                  <span className="lobby-group-note">
                    {MODES.find((option) => option.value === selectedMode)?.caption ?? ""}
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
                  className="mode-select lobby-anim"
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
                        setSelectedMode(option.value);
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
                  className="action-button primary start-button lobby-anim"
                  onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                  onClick={() => void launchRound(gameSession, capitalKrw)}
                >
                  이어하기 ({gameSession?.challenge_years}년 · {cumulativeDays.toLocaleString("ko-KR")}/
                  {totalTargetDays.toLocaleString("ko-KR")}일)
                </button>
              )}
              <button
                type="button"
                className={`action-button ${inProgress ? "secondary" : "primary"} start-button lobby-anim`}
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={() => void startNewGame()}
              >
                {gameOver ? "새 챌린지 시작하기" : inProgress ? "새 챌린지 시작 (기록 초기화)" : "챌린지 시작하기"}
              </button>
            </div>
          </div>
        </section>
      )}

      {phase === "loading" && (
        <section className="skeleton-card" aria-label="라운드를 준비하고 있어요">
          <div className="skeleton-line short" />
          <div className="skeleton-chart" />
          <p className="loading-note">랜덤 종목과 시점을 고르고 있어요…</p>
        </section>
      )}

      {round && phase !== "idle" && phase !== "loading" && (
        <>
          {showFinishFlow && (
            <div
              className="finish-steps"
              ref={finishStepsRef}
              role="tablist"
              aria-label="완주 화면 단계"
            >
              <span className="sliding-pill" ref={finishStepPillRef} aria-hidden="true" />
              <button
                type="button"
                role="tab"
                aria-selected={finishStep === "chart"}
                className={finishStep === "chart" ? "active" : ""}
                onClick={() => {
                  if (finishStep !== "chart") {
                    playSfx("tick");
                    setFinishStep("chart");
                  }
                }}
              >
                <span className="step-num">1</span>
                마지막 차트
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={finishStep === "result"}
                className={finishStep === "result" ? "active" : ""}
                onClick={() => {
                  if (finishStep !== "result") {
                    setFinishStep("result");
                  }
                }}
              >
                <span className="step-num">2</span>
                완주 결과
              </button>
            </div>
          )}

          {isFinishResultStep ? (
            <div className="action-slot is-finish-result" aria-live="polite">
              <FinishPanel
                years={years}
                nickname={nickname}
                record={record}
                busy={recordBusy}
                error={recordError}
                totalReturnPct={totalReturnPct}
                benchmark={benchmark}
                cumulativeDays={cumulativeDays}
                tradesCount={tradesCount}
                winTradesCount={winTradesCount}
                equityCurve={analytics.equityCurve}
                lastRoundBars={revealBars ?? bars}
                shareData={shareData}
                onSaveNickname={(name) => void handlePatchNickname(name)}
                onRetryRecord={() => {
                  if (gameSession) void saveRecordNow(gameSession.game_token, nickname);
                }}
                onLeaderboard={openLeaderboard}
                onPlayerStats={() => openPlayerStats(nickname)}
                onRestart={() => void startNewGame()}
              />
            </div>
          ) : (
            <div className="arena-workspace">
              <div className="arena-main">
                <section className="round-head">
                  <div className="round-title">
                    <strong className="symbol">
                      {revealed && identity ? <span ref={symbolRef}>{identity.symbol}</span> : "???"}
                    </strong>
                    <span className="stock-name" ref={stockNameRef}>
                      {shownName}
                    </span>
                    <span
                      className={`market-badge ${marketBadgeClass(identity?.market)}`}
                      ref={marketBadgeRef}
                    >
                      {marketLabel}
                    </span>
                  </div>
                  <div className="round-stats">
                    <span className="stat">
                      <span className="stat-label">{revealed ? "선택 시점" : "경과 봉"}</span>
                      <strong>
                        {revealed && identity ? (
                          <span ref={decisionTimeRef}>{identity.decision_time}</span>
                        ) : (
                          currentTime
                        )}
                      </strong>
                    </span>
                  </div>
                </section>

                <section className="chart-card" ref={chartCardRef}>
                  {showBeatCharge && (
                    <div
                      className={`beat-charge-track ${beatTone}`}
                      style={{ "--beat-ms": `${MODE_BEAT_MS[activeMode]}ms` } as CSSProperties}
                      aria-hidden="true"
                    >
                      <span
                        key={beatKey}
                        className="beat-charge-fill"
                        style={{
                          animationDuration: `${MODE_BEAT_MS[activeMode]}ms`,
                          animationPlayState: paused ? "paused" : "running",
                        }}
                      />
                    </div>
                  )}
                  <CandleChart
                    bars={displayBars}
                    markers={markers}
                    entryPrice={view?.entry_price ?? result?.entry_price ?? null}
                    exitPrice={result?.exit_price ?? null}
                    exitTitle={
                      result && result.action !== "PASS" && result.action !== "AUTO_PASS"
                        ? "매도가"
                        : "패스가"
                    }
                    revealed={revealed}
                    revealView={revealView}
                    onRevealView={setRevealView}
                    resetKey={`${round.round_id}:${revealed ? "revealed" : "play"}`}
                    labelByTime={labelByTime}
                    hoverTooltip={revealed && !!result}
                    hoverBasePrice={result?.exit_price ?? null}
                    hoverBaseLabel={
                      result && result.action !== "PASS" && result.action !== "AUTO_PASS"
                        ? "매도가"
                        : "패스가"
                    }
                    paused={paused}
                    canPause={!revealed && round.mode !== "manual"}
                    pauseBusy={pauseBusy}
                    onTogglePause={() => void handleTogglePause()}
                    streaming={isStreaming}
                    onBridge={(bridge) => {
                      chartBridgeRef.current = bridge;
                    }}
                    toolbarStatus={isDesktop ? null : <LiveHud {...hudProps} active={holding} />}
                    overlay={
                      <ChartFxOverlay
                        bridgeRef={chartBridgeRef}
                        fx={fx}
                        active={phase === "playing" || phase === "long"}
                        tone={hudTone}
                      />
                    }
                  />
                </section>
              </div>

              <aside className="arena-side" aria-label="트레이딩 사이드바">
                <LiveHud {...hudProps} active={holding} variant="panel" />
                {revealed && result ? (
                  <RevealPanel
                    result={result}
                    isGameOver={gameOver}
                    detailed={isDesktop}
                    onNext={() => {
                      if (gameOver) setFinishStep("result");
                      else void startRound();
                    }}
                    onRestart={() => void startNewGame()}
                  />
                ) : (
                  <>
                    <Week52Gauge low={week52Low} high={week52High} current={week52Current} />
                    <DecisionBar
                      status={holding ? "long" : "playing"}
                      busy={busy}
                      disabled={recovery !== null}
                      paused={paused}
                      slippagePct={slippagePct}
                      mode={round.mode}
                      onDecide={(action) => void handleDecide(action)}
                      onAdvance={() => void handleAdvance()}
                    />
                  </>
                )}
                <SessionTracker
                  equityCurve={analytics.equityCurve}
                  history={gameHistory}
                  winRatePct={winRatePct}
                  tradesCount={tradesCount}
                  roundsPlayed={roundsPlayed}
                  cumulativeDays={cumulativeDays}
                  targetDays={totalTargetDays}
                  streak={currentStreak}
                />
              </aside>
            </div>
          )}
        </>
      )}

        </> 
      )}

      <KineticCutin event={cutin} onDone={handleCutinDone} />

      <MatchmakingShutter
        active={phase === "loading"}
        years={years}
        mode={round?.mode ?? selectedMode}
        outcome={shutterOutcome}
        onOpen={handleShutterOpen}
      />

      <footer>
        시드 1천만원 · 매수·매도 슬리피지 0.5% · 승·패 모두 익명 기록 · 자산·일수는 새로고침 후에도 유지돼요
      </footer>
        </>
      )}

      <FeedbackModal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        phase={phase}
        years={selectedYears}
        mode={selectedMode}
        roundId={round?.round_id ?? null}
        nickname={nickname}
      />
      </div>
    </main>
  );
}
