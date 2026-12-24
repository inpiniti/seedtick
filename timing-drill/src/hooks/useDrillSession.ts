import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { SeriesMarker, Time, UTCTimestamp } from "lightweight-charts";
import {
  advanceRound,
  aiStep,
  ApiError,
  createRound,
  decide,
  fetchBenchmarks,
  fetchMyRankProfile,
  isRoundAlreadyEnded,
  isRoundLost,
  isSessionExpired,
  saveRecord,
  setRoundPaused,
  startGame,
  updateNickname,
  viewRound,
} from "../api";
import { buildAnalytics } from "../analytics";
import { getClientId } from "../clientId";
import { formatKrw, formatSignedPct, localizeError, t, useLocale } from "../i18n";
import type { CutinEvent } from "../components/KineticCutin";
import type { ShutterOutcome } from "../components/MatchmakingShutter";
import { useTheme } from "../components/ThemeProvider";
import { buildResultMarkers } from "../markers";
import { bumpStatsVersion } from "../playerStatsCache";
import { gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import type { ChartBridge, FxEvent } from "../motion/types";
import {
  appendReplay,
  buildReplayRecord,
  loadReplayRecords,
  persistReplayRecords,
  type ReplayRecord,
} from "../replay";
import { SHARE_SITE_URL, type ShareCardData } from "../shareCard";
import { targetDays, tierOf } from "../tier";
import type {
  Bar,
  BenchmarkInfo,
  ChallengeYears,
  DecisionResult,
  GameSession,
  RankProfile,
  RecordResponse,
  RoundCreated,
  RoundSummary,
  TimingMode,
  UserAction,
  ViewResponse,
} from "../types";
import { usePersistedState } from "../usePersistedState";
import type { Page } from "./useDrillNavigation";

export type Phase = "idle" | "loading" | "playing" | "long" | "revealed";
export type FinishStep = "chart" | "result";
export type Recovery = "round-lost" | "session-expired" | null;

export const INITIAL_CAPITAL_KRW = 10_000_000;

export const MODE_BEAT_MS: Record<TimingMode, number> = {
  "1s": 1000,
  "3s": 3000,
  "5s": 5000,
  manual: 0,
};

const FALLBACK_BENCHMARKS: Record<ChallengeYears, BenchmarkInfo> = {
  // 서버가 내려주는 값과 같은 방식: 10년 상승률에서 기간마다 같은 연환산으로 나눈 추정값.
  1: { symbol: "SPY", name: "S&P 500 (추정)", years: 1, return_pct: 12, start_date: "", end_date: "" },
  3: { symbol: "SPY", name: "S&P 500 (추정)", years: 3, return_pct: 40, start_date: "", end_date: "" },
  5: { symbol: "SPY", name: "S&P 500 (추정)", years: 5, return_pct: 76, start_date: "", end_date: "" },
  10: { symbol: "SPY", name: "S&P 500 (추정)", years: 10, return_pct: 210, start_date: "", end_date: "" },
};

const POLL_ERROR = "새 봉을 불러오지 못했어요. 다시 연결할게요.";

// AI 플레이 중 라운드가 공개된 뒤 다음 라운드로 자동 전환하기까지의 대기 시간.
// 즉시(0ms) 전환하되 타이머를 한 번 거치게 해 정산 이펙트(누적 일수·기록 반영)가
// 먼저 커밋된 뒤 시작 요청이 나가도록 한다.
const AI_AUTO_NEXT_MS = 0;

export function signedPct(value: number): string {
  return formatSignedPct(value);
}

export function krw(value: number): string {
  return formatKrw(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "잠시 연결이 어려워요. 다시 시도해 주세요.";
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

/**
 * 폴링 응답이 표시 상태를 실제로 바꾸지 않았다면 기존 view 객체를 유지한다.
 * 봉이 없을 때 매 응답마다 화면 전체를 다시 렌더링하지 않도록 하기 위한 비교다.
 */
function isSameView(previous: ViewResponse | null, next: ViewResponse): boolean {
  if (!previous) return false;
  return (
    previous.status === next.status &&
    previous.current_price === next.current_price &&
    previous.current_time === next.current_time &&
    previous.elapsed_bars === next.elapsed_bars &&
    previous.remaining_bars === next.remaining_bars &&
    previous.bet_krw === next.bet_krw &&
    previous.entry_price === next.entry_price &&
    previous.paused === next.paused &&
    previous.week52_low === next.week52_low &&
    previous.week52_high === next.week52_high &&
    previous.result === next.result &&
    previous.game?.game_id === next.game?.game_id &&
    previous.game?.capital_krw === next.game?.capital_krw &&
    previous.game?.cumulative_days === next.game?.cumulative_days &&
    previous.game?.rounds_played === next.game?.rounds_played &&
    previous.game?.trades_count === next.game?.trades_count &&
    previous.game?.win_trades_count === next.game?.win_trades_count &&
    previous.game?.bet_krw === next.game?.bet_krw &&
    previous.game?.bet_streak === next.game?.bet_streak &&
    previous.ai_action === next.ai_action &&
    previous.ai_model === next.ai_model &&
    previous.ai_prob_profit_20d === next.ai_prob_profit_20d &&
    previous.ai_expected_ret_20d_net === next.ai_expected_ret_20d_net &&
    previous.ai_expected_ret_5d_pct === next.ai_expected_ret_5d_pct &&
    previous.ai_llm_verdict === next.ai_llm_verdict
  );
}

/**
 * 폴링 응답의 게임 세션이 이전과 같다면 기존 객체를 유지한다.
 * 서버가 매 응답마다 새 객체를 내려주므로, 이 비교가 없으면 250ms마다
 * 앱 전체가 다시 렌더링되고 localStorage에도 다시 쓰게 된다.
 */
function isSameGameSession(previous: GameSession | null, next: GameSession): boolean {
  if (!previous) return false;
  return (
    previous.game_id === next.game_id &&
    previous.challenge_years === next.challenge_years &&
    previous.mode === next.mode &&
    previous.initial_capital_krw === next.initial_capital_krw &&
    previous.capital_krw === next.capital_krw &&
    previous.target_days === next.target_days &&
    previous.cumulative_days === next.cumulative_days &&
    previous.rounds_played === next.rounds_played &&
    previous.trades_count === next.trades_count &&
    previous.win_trades_count === next.win_trades_count &&
    previous.bet_krw === next.bet_krw &&
    previous.bet_streak === next.bet_streak &&
    previous.game_token === next.game_token
  );
}

/**
 * 서버 응답 봉을 상태 뒤에 붙인다. 서버 커서는 응답마다 전진하므로 정상 흐름에서는
 * 겹치지 않지만, 결정 응답과 폴링 응답이 경합하면 같은 봉이 두 번 들어올 수 있어
 * 이미 있는 시각의 봉은 걸러 낸다.
 */
function mergeBars(previous: Bar[], incoming: Bar[]): Bar[] {
  if (incoming.length === 0) return previous;
  const lastTime = previous[previous.length - 1]?.time ?? Number.NEGATIVE_INFINITY;
  const fresh = incoming.filter((bar) => bar.time > lastTime);
  return fresh.length > 0 ? [...previous, ...fresh] : previous;
}

function isRoundSummary(value: unknown): value is RoundSummary {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.gameId === "string" &&
    typeof row.roundId === "string" &&
    (row.action === "SELL" ||
      row.action === "PASS" ||
      row.action === "AUTO_SELL" ||
      row.action === "AUTO_PASS") &&
    isFiniteNumber(row.pnlPct) &&
    isFiniteNumber(row.pnlKrw) &&
    isFiniteNumber(row.holdingBars) &&
    isFiniteNumber(row.gameDays) &&
    isFiniteNumber(row.capitalAfter) &&
    isFiniteNumber(row.cumulativeDaysAfter)
  );
}

interface UseDrillSessionOptions {
  activePage: Page;
  rootRef: RefObject<HTMLElement | null>;
  chartBridgeRef: RefObject<ChartBridge | null>;
}

/**
 * 타이밍 드릴 게임 세션·라운드 폴링·복구·정산·리플레이·모션 이벤트를 통합 관리하는 딥 모듈 훅.
 */
export function useDrillSession({ activePage, rootRef, chartBridgeRef }: UseDrillSessionOptions) {
  const locale = useLocale();
  const { palette } = useTheme();
  const [phase, setPhase] = useState<Phase>("idle");
  const [round, setRound] = useState<RoundCreated | null>(null);
  const [view, setView] = useState<ViewResponse | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [liveBuyTime, setLiveBuyTime] = useState<number | null>(null);
  const [revealView, setRevealView] = useState<"full" | "trade">("full");
  const [finishStep, setFinishStep] = useState<FinishStep>("chart");
  const [busy, setBusy] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [paused, setPaused] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  const aiEnabledRef = useRef(false);
  aiEnabledRef.current = aiEnabled;
  const toggleAi = useCallback(() => setAiEnabled((value) => !value), []);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<Recovery>(null);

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
  const [history, setHistory] = usePersistedState<RoundSummary[]>(
    "timing-drill:v2:history",
    [],
    (value): value is RoundSummary[] => Array.isArray(value) && value.every(isRoundSummary),
  );
  const [replays, setReplays] = useState<ReplayRecord[]>(() => loadReplayRecords());

  // 저장 실패 시에도 메모리 속 기록은 줄이지 않는다. 저장본만 조절하는 건 persistReplayRecords가 맡는다.
  useEffect(() => {
    persistReplayRecords(replays);
  }, [replays]);

  const [benchmarks, setBenchmarks] = useState<BenchmarkInfo[]>([]);
  const [record, setRecord] = useState<RecordResponse | null>(null);
  const [recordBusy, setRecordBusy] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [rankProfile, setRankProfile] = useState<RankProfile | null>(null);

  const [shutterOutcome, setShutterOutcome] = useState<ShutterOutcome>("success");
  const [fx, setFx] = useState<FxEvent | null>(null);
  const [beatKey, setBeatKey] = useState(0);
  const [cutin, setCutin] = useState<CutinEvent | null>(null);
  const [streakView, setStreakView] = useState<{ value: number; breaking: boolean }>({
    value: 0,
    breaking: false,
  });
  const [capitalDelta, setCapitalDelta] = useState<{ id: number; amount: number } | null>(null);

  const settledRoundsRef = useRef<Set<string>>(new Set());
  // AI 자동 다음 라운드가 이미 예약된 라운드. 타이머 중복 실행을 막는다.
  const autoNextRoundsRef = useRef<Set<string>>(new Set());
  const decisionSeqRef = useRef(0);
  const recordingRef = useRef<Set<string>>(new Set());
  const awayPauseRef = useRef(false);
  const retryRef = useRef<() => void>(() => {});
  const firedCutinKeysRef = useRef<Set<string>>(new Set());
  const streakTimerRef = useRef<number | null>(null);
  const fxIdRef = useRef(0);
  const cutinIdRef = useRef(0);
  const deltaIdRef = useRef(0);
  const lastBeatRef = useRef<string | null>(null);
  // 폴링 응답이 소속 라운드를 식별하기 위한 최신 라운드 id. 이펙트 정리 후 도착한
  // 이전 라운드 응답의 봉을 새 라운드 목록에 섞지 않기 위해 쓴다.
  const roundIdRef = useRef<string | null>(null);
  roundIdRef.current = round?.round_id ?? null;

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
        label: `${t("cutin.profit", { pct: signedPct(result.pnl_pct) })}`,
        sub: result.action === "AUTO_SELL" ? t("cutin.autoProfit") : t("cutin.bigProfit"),
        tone: "hot",
      });
    } else if (isPass && result.tone === "good" && result.worst_return_pct <= -10) {
      firedCutinKeysRef.current.add(key);
      setCutin({
        id: ++cutinIdRef.current,
        label: t("cutin.dropDefense"),
        sub: t("cutin.worstAvoided", { pct: signedPct(result.worst_return_pct) }),
        tone: "cool",
      });
    }
  }, []);

  const triggerChallengeCompleteCutin = useCallback(() => {
    setCutin({
      id: ++cutinIdRef.current,
      label: t("cutin.challengeComplete"),
      sub: t("cutin.challengeCompleteSub"),
      tone: "win",
    });
  }, []);

  const applyView = useCallback(
    (res: ViewResponse) => {
      if (res.new_bars.length > 0) {
        setBars((previous) => mergeBars(previous, res.new_bars));
      }
      maybeFireResultCutin(res.result);
      const game = res.game;
      if (game) {
        setGameSession((previous) => (isSameGameSession(previous, game) ? previous : game));
      }
      setPaused(res.paused);
      setView((previous) => (isSameView(previous, res) ? previous : res));
      setPhase(res.status);
    },
    [maybeFireResultCutin, setGameSession],
  );

  const goHome = useCallback(() => {
    setRecovery(null);
    setPaused(false);
    setRound(null);
    setView(null);
    setBars([]);
    setLiveBuyTime(null);
    setFinishStep("chart");
    setError(null);
    setBusy(false);
    setShutterOutcome("cancel");
    setPhase("idle");
    setFx(null);
    setCapitalDelta(null);
  }, []);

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
      setLiveBuyTime(null);
      setRevealView("full");
      setFinishStep("chart");
      setFx(null);
      try {
        const created = await createRound("1d", nextCapital, selectedMode, session?.game_token);
        if (created.game) {
          setGameSession(created.game);
          setCapitalKrw(created.game.capital_krw);
          setCumulativeDays(created.game.cumulative_days);
        }
        setRound(created);
        if (created.result) {
          setBars(created.result.reveal_bars);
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
      autoNextRoundsRef.current.clear();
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
  }, [
    launchRound,
    selectedMode,
    selectedYears,
    setCapitalKrw,
    setCumulativeDays,
    setGameSession,
    setHistory,
  ]);

  useEffect(() => {
    let cancelled = false;
    void fetchBenchmarks()
      .then((res) => {
        if (!cancelled && res.items.length > 0) setBenchmarks(res.items);
      })
      .catch(() => {
        // 조회 실패 시 기간별 추정치를 사용한다.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== "playing" && phase !== "long") return;
    if (recovery !== null) return;
    if (activePage !== "game") return;
    if (paused) return;
    if (round?.mode === "manual") return;
    const roundId = round?.round_id;
    if (!roundId) return;

    // 고정 주기로 보내고 응답을 기다리지 않는다(파이프라이닝). 응답을 기다렸다 보내면
    // 주기가 응답시간 이하로 못 내려가, 느린 회선에서는 봉이 두 개씩 묶여 도착한다.
    // 겹쳐 보낸 응답은 elapsed_bars 단조성으로 순서가 어긋난 상태를 걸러 낸다.
    const beatMs = round?.speed_ms || MODE_BEAT_MS[round?.mode ?? "1s"];
    const intervalMs = Math.min(250, Math.max(100, beatMs / 4));
    const MAX_IN_FLIGHT = 4;

    let cancelled = false;
    let stopped = false;
    let inFlight = 0;
    let failures = 0;
    let appliedElapsed = -1;
    let timer = 0;

    const schedule = (delay: number) => {
      if (!cancelled && !stopped) timer = window.setTimeout(tick, delay);
    };

    const currentDelay = () => intervalMs * 2 ** Math.min(failures, 3);

    const mergeOnly = (res: ViewResponse) => {
      if (roundIdRef.current !== roundId) return;
      if (res.new_bars.length > 0) {
        setBars((previous) => mergeBars(previous, res.new_bars));
      }
    };

    const tick = () => {
      if (cancelled || stopped) return;
      if (document.visibilityState !== "visible") {
        schedule(1000);
        return;
      }
      // 다음 전송을 먼저 예약해 응답 속도와 무관하게 주기를 고정한다.
      schedule(currentDelay());
      // AI 모드의 ai-step은 후보 봉에서 LLM 감사가 걸려 수 초~수십 초 걸릴 수 있어 겹쳐 보내지 않는다.
      // (일반 폴링은 싸므로 기존 파이프라이닝 유지)
      const maxInFlight = aiEnabledRef.current ? 1 : MAX_IN_FLIGHT;
      if (inFlight >= maxInFlight) return;
      inFlight += 1;
      const seq = decisionSeqRef.current;
      // AI 모드에서는 폴링 대신 서버 AI의 한 걸음을 같은 주기로 요청한다.
      void (aiEnabledRef.current ? aiStep(roundId) : viewRound(roundId))
        .then((res) => {
          if (stopped) return;
          if (cancelled || decisionSeqRef.current !== seq) {
            // 결정 처리 중이거나 이펙트가 교체된 응답: 상태는 버려도 봉은 버리지 않는다.
            // 서버 커서는 이미 전진했으므로 봉까지 버리면 그 봉이 영구히 유실된다.
            mergeOnly(res);
            return;
          }
          if (res.elapsed_bars < appliedElapsed) {
            // 겹쳐 보낸 요청이 서버에서 순서가 바뀐 응답. 봉만 취하고 상태는 버린다.
            mergeOnly(res);
            return;
          }
          failures = 0;
          appliedElapsed = res.elapsed_bars;
          setError((current) => (current === POLL_ERROR ? null : current));
          applyView(res);
          if (res.status === "revealed") stopped = true;
        })
        .catch((err: unknown) => {
          if (cancelled || stopped || decisionSeqRef.current !== seq) return;
          if (aiEnabledRef.current && err instanceof ApiError && err.status === 503) {
            // 서버에 모델이 없으면 AI를 끄고 사유를 보여준다. 폴링은 일반 모드로 복귀한다.
            stopped = true;
            setAiEnabled(false);
            setError(messageOf(err));
            return;
          }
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
            void viewRound(roundId)
              .then((res) => {
                if (stopped) return;
                if (cancelled || decisionSeqRef.current !== seq) {
                  mergeOnly(res);
                  return;
                }
                appliedElapsed = Math.max(appliedElapsed, res.elapsed_bars);
                applyView(res);
                if (res.status === "revealed") stopped = true;
              })
              .catch(() => {
                failures += 1;
                if (failures === 4) setError(POLL_ERROR);
              });
            return;
          }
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
          inFlight = Math.max(0, inFlight - 1);
        });
    };

    schedule(0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase, recovery, paused, round?.round_id, round?.mode, round?.speed_ms, activePage, applyView]);

  // 수동 모드는 폴링이 없어 AI가 직접 봉을 넘기며 플레이한다 (서버 ai-step이 1봉 전진 후 판단).
  useEffect(() => {
    if (!aiEnabled || !round || round.mode !== "manual") return;
    if (phase !== "playing" && phase !== "long") return;
    if (paused || recovery !== null || activePage !== "game") return;
    const roundId = round.round_id;
    let cancelled = false;
    let inFlight = false;
    const step = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const res = await aiStep(roundId);
        if (cancelled) return;
        if (res.new_bars.length > 0) {
          setBars((previous) => mergeBars(previous, res.new_bars));
        }
        applyView(res);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 503) {
          setAiEnabled(false);
          setError(messageOf(err));
        }
      } finally {
        inFlight = false;
      }
    };
    void step();
    const timer = window.setInterval(() => void step(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [aiEnabled, phase, paused, recovery, activePage, round?.round_id, round?.mode, applyView]);

  const result = view?.result ?? null;
  const resultKey = result ? `${round?.round_id ?? ""}:${result.exit_time}:${result.action}` : null;

  useEffect(() => {
    if (!result || !round || settledRoundsRef.current.has(round.round_id)) return;
    settledRoundsRef.current.add(round.round_id);
    if (result.instant) return;
    setReplays((previous) => appendReplay(previous, buildReplayRecord(round.round_id, result)));
    const game = view?.game;
    const capitalAfter = game ? game.capital_krw : Math.max(0, capitalKrw + result.pnl_krw);
    const daysAfter = game ? game.cumulative_days : cumulativeDays + (result.game_days || 1);
    if (game) {
      setGameSession(game);
      setCapitalKrw(game.capital_krw);
      setCumulativeDays(game.cumulative_days);
    } else {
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
  }, [
    result,
    round,
    view?.game,
    gameSession?.game_id,
    capitalKrw,
    cumulativeDays,
    setCapitalKrw,
    setCumulativeDays,
    setGameSession,
    setHistory,
    setReplays,
  ]);

  const saveRecordNow = useCallback(
    async (token: string, name: string) => {
      setRecordBusy(true);
      setRecordError(null);
      try {
        const saved = await saveRecord(token, name);
        setRecord(saved);
        setNickname(saved.record.nickname);
        bumpStatsVersion();
      } catch (err) {
        setRecordError(messageOf(err));
      } finally {
        setRecordBusy(false);
      }
    },
    [setNickname],
  );

  const refreshRankProfile = useCallback(async () => {
    try {
      const clientId = await getClientId();
      const res = await fetchMyRankProfile(clientId);
      setRankProfile(res.profile);
    } catch {
      // 랭크 UI는 보조 정보라 조회 실패 시 기존 값을 유지한다.
    }
  }, []);

  // 기기 랭크는 최초 진입, 새 게임, 티어 반영, 닉네임 복구 시 갱신한다.
  useEffect(() => {
    void refreshRankProfile();
  }, [
    refreshRankProfile,
    gameSession?.game_id,
    record?.recovery_code,
    record?.tier_update?.rating_after,
  ]);

  useEffect(() => {
    if (!gameSession) return;
    if (cumulativeDays < gameSession.target_days) return;
    if (recordingRef.current.has(gameSession.game_id)) return;
    recordingRef.current.add(gameSession.game_id);
    void saveRecordNow(gameSession.game_token, nickname);
  }, [cumulativeDays, gameSession, nickname, saveRecordNow]);

  const handleDecide = useCallback(
    async (action: UserAction) => {
      if (!round || busy || paused || aiEnabledRef.current) return;
      const seq = ++decisionSeqRef.current;
      setBusy(true);
      setError(null);

      playSfx(action === "BUY" ? "buy" : action === "SELL" ? "sell" : "pass");
      if (rootRef.current && !prefersReducedMotion()) {
        gsap.fromTo(
          rootRef.current,
          { scale: 1.012 },
          { scale: 1, duration: 0.26, ease: "power2.out", clearProps: "transform" },
        );
      }
      // 클릭 시점에 실제로 차트에 그려져 있던 봉을 체결 기준으로 삼는다. 도착한 봉은
      // 스태거로 한 박자 늦게 그려질 수 있고, 서버 허용 봉은 요청 비행 시간 동안
      // 더 앞으로 넘어갈 수 있어, 그려진 봉의 경과 개수를 서버에 함께 보낸다.
      const decisionBarTime = round.context_bars[round.context_bars.length - 1]?.time;
      const decisionIndex =
        decisionBarTime !== undefined
          ? bars.findIndex((bar) => bar.time === decisionBarTime)
          : -1;
      const drawnTime = chartBridgeRef.current?.getLatestBarTime?.() ?? null;
      const drawnIndex =
        drawnTime !== null ? bars.findIndex((bar) => bar.time === drawnTime) : -1;
      const intendedIndex = drawnIndex >= 0 ? drawnIndex : bars.length - 1;
      const intendedBar = bars[intendedIndex];
      const intendedElapsed =
        decisionIndex >= 0 && intendedIndex >= 0
          ? Math.max(0, intendedIndex - decisionIndex)
          : undefined;
      const pointFor = (bar: Bar | undefined) =>
        bar
          ? (chartBridgeRef.current?.getPoint(
              bar.time,
              action === "PASS" ? (intendedBar?.close ?? bar.close) : bar.close,
            ) ?? null)
          : null;
      const point =
        pointFor(intendedBar) ??
        pointFor(bars[bars.length - 2]) ??
        pointFor(bars[bars.length - 1]);
      if (action === "BUY" && intendedBar) {
        // 체결 마커를 응답 전에 먼저 그린다. 실제 진입 봉은 응답 도착 시 확정 봉으로 교체된다.
        setLiveBuyTime(intendedBar.time);
      }
      if (point) {
        const liveEntry = view?.entry_price ?? round.decision_price;
        const liveCurrent = intendedBar?.close ?? view?.current_price ?? null;
        const livePct =
          action === "SELL" && liveEntry > 0 && liveCurrent !== null
            ? ((liveCurrent - liveEntry) / liveEntry) * 100
            : null;
        const label =
          action === "BUY"
            ? t("action.BUY")
            : action === "PASS"
              ? t("action.PASS")
              : livePct !== null
                ? `${t("action.SELL")} ${signedPct(livePct)}`
                : t("action.SELL");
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
        const res = await decide(round.round_id, action, intendedElapsed);
        const superseded = decisionSeqRef.current !== seq;
        if (!superseded) {
          // 응답을 적용하기 전에 시작된 폴링을 무효화한다. 결정 전에 서버가 처리한 폴링
          // 응답이 뒤늦게 도착해 long 상태를 playing으로 되돌리는 경합을 막는다.
          decisionSeqRef.current += 1;
        }
        if (res.new_bars.length > 0) {
          setBars((previous) => mergeBars(previous, res.new_bars));
        }
        if (action === "BUY" && res.status === "long") {
          // 서버가 확정한 진입 봉으로 교체한다. 구 서버는 entry_time이 없으므로
          // 클릭 시점의 의도 봉(낙관 표시)을 그대로 둔다.
          if (res.entry_time != null) {
            setLiveBuyTime(res.entry_time);
          } else if (intendedBar) {
            setLiveBuyTime(intendedBar.time);
          }
        }
        if (superseded) return;
        maybeFireResultCutin(res.result);
        if (res.game) setGameSession(res.game);
        setPaused(res.paused);
        setView(res);
        setPhase(res.status);
      } catch (err) {
        if (action === "BUY") setLiveBuyTime(null);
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
              retryRef.current = () => void handleDecide(action);
              setError(messageOf(err));
            });
        } else {
          retryRef.current = () => void handleDecide(action);
          setError(messageOf(err));
        }
      } finally {
        setBusy(false);
      }
    },
    [applyView, bars, busy, chartBridgeRef, maybeFireResultCutin, paused, rootRef, round, setGameSession, view?.current_price, view?.entry_price],
  );

  const handleAdvance = useCallback(async () => {
    if (!round || round.mode !== "manual" || busy || aiEnabledRef.current) return;
    const seq = decisionSeqRef.current;
    setBusy(true);
    setError(null);
    try {
      const res = await advanceRound(round.round_id);
      if (decisionSeqRef.current !== seq) return;
      if (res.new_bars.length > 0) {
        setBars((previous) => mergeBars(previous, res.new_bars));
      }
      maybeFireResultCutin(res.result);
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
  }, [applyView, busy, maybeFireResultCutin, round, setGameSession]);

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
      .catch(() => {});
  }, [activePage, applyView, busy, pauseBusy, phase, paused, recovery, round]);

  const handlePatchNickname = useCallback(
    async (name: string): Promise<RecordResponse | null> => {
      if (!record || !gameSession) return null;
      setRecordBusy(true);
      setRecordError(null);
      try {
        const updated = await updateNickname(record.record.game_id, gameSession.game_token, name);
        setRecord(updated);
        setNickname(updated.record.nickname);
        bumpStatsVersion();
        return updated;
      } catch (err) {
        setRecordError(messageOf(err));
        return null;
      } finally {
        setRecordBusy(false);
      }
    },
    [gameSession, record, setNickname],
  );

  // 새 봉 도착마다 박자 게이지 리셋 & 박자음
  useEffect(() => {
    const time = view?.current_time;
    if (!time || time === lastBeatRef.current) return;
    lastBeatRef.current = time;
    setBeatKey((value) => value + 1);
    if ((phase === "playing" || phase === "long") && !paused && recovery === null) {
      playSfx("beat");
    }
  }, [view?.current_time, phase, paused, recovery]);

  const markers = useMemo<SeriesMarker<Time>[]>(() => {
    if (result) return buildResultMarkers(result, palette);
    if (liveBuyTime !== null) {
      return [
        {
          time: liveBuyTime as UTCTimestamp,
          position: "belowBar",
          shape: "arrowUp",
          color: palette.markerBuy,
          text: t("action.BUY"),
          size: 2,
        },
      ];
    }
    return [];
  }, [liveBuyTime, palette, result, locale]);

  const years = gameSession?.challenge_years ?? selectedYears;
  const totalTargetDays = gameSession?.target_days ?? targetDays(years);
  const benchmark = benchmarkOf(years);
  const totalReturnPct = ((capitalKrw - INITIAL_CAPITAL_KRW) / INITIAL_CAPITAL_KRW) * 100;
  const gameOver = cumulativeDays >= totalTargetDays;

  // AI에게 맡긴 상태에서는 결과 화면에서 멈추지 않고 다음 라운드로 자동 전환한다.
  // 챌린지가 끝난(gameOver) 라운드는 최종 결과 화면을 보여주기 위해 자동 전환하지 않는다.
  // 수동으로 먼저 "다음 라운드"를 누르면 phase가 바뀌어 타이머가 정리되므로 중복 시작이 없다.
  useEffect(() => {
    if (!aiEnabled || phase !== "revealed" || !result || !round) return;
    if (recovery !== null || activePage !== "game") return;
    // 대기 없이 바로 전환하므로, 누적 일수 상태가 정산 이펙트보다 늦게 갱신돼도
    // 서버 세션값으로 챌린지 완료 여부를 먼저 판단해 마지막 라운드 뒤에는 멈춘다.
    const doneDays = view?.game?.cumulative_days ?? cumulativeDays;
    const doneTarget = view?.game?.target_days ?? totalTargetDays;
    if (doneDays >= doneTarget) return;
    const roundId = round.round_id;
    if (autoNextRoundsRef.current.has(roundId)) return;
    const timer = window.setTimeout(() => {
      if (autoNextRoundsRef.current.has(roundId)) return;
      autoNextRoundsRef.current.add(roundId);
      void startRound();
    }, AI_AUTO_NEXT_MS);
    return () => window.clearTimeout(timer);
  }, [aiEnabled, phase, result, round, view?.game, cumulativeDays, totalTargetDays, recovery, activePage, startRound]);

  const gameId = gameSession?.game_id ?? null;
  const gameHistory = useMemo(
    () => (gameId ? history.filter((row) => row.gameId === gameId) : history),
    [gameId, history],
  );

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

  useEffect(
    () => () => {
      if (streakTimerRef.current !== null) window.clearTimeout(streakTimerRef.current);
    },
    [],
  );

  const analytics = useMemo(() => buildAnalytics(gameHistory, INITIAL_CAPITAL_KRW), [gameHistory]);
  const tier = record?.record.tier ?? tierOf(totalReturnPct, benchmark.return_pct, years);
  const isWin = record?.record.is_win ?? totalReturnPct > benchmark.return_pct;
  const alphaPct = record?.record.alpha_pct ?? totalReturnPct - benchmark.return_pct;
  const tradesCount = gameSession?.trades_count ?? 0;
  const winTradesCount = gameSession?.win_trades_count ?? 0;
  const winRatePct = tradesCount > 0 ? Math.round((winTradesCount / tradesCount) * 100) : 0;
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

  return {
    phase,
    round,
    view,
    bars,
    markers,
    result,
    resultKey,
    revealView,
    setRevealView,
    finishStep,
    setFinishStep,
    busy,
    pauseBusy,
    paused,
    error: localizeError(error),
    clearError: () => setError(null),
    retryError: () => retryRef.current(),
    recovery,
    selectedMode,
    setSelectedMode,
    selectedYears,
    setSelectedYears,
    gameSession,
    nickname,
    capitalKrw,
    cumulativeDays,
    replays,
    record,
    recordBusy,
    recordError: localizeError(recordError),
    rankProfile,
    refreshRankProfile,
    shutterOutcome,
    fx,
    clearFx: () => setFx(null),
    beatKey,
    cutin,
    clearCutin: (id: number) => setCutin((cur) => (cur?.id === id ? null : cur)),
    streakView,
    capitalDelta,
    clearCapitalDelta: () => setCapitalDelta(null),
    years,
    totalTargetDays,
    benchmark,
    benchmarkOf,
    totalReturnPct,
    gameOver,
    inProgress: !!gameSession && cumulativeDays > 0 && !gameOver,
    gameHistory,
    currentStreak,
    analytics,
    tier,
    isWin,
    alphaPct,
    tradesCount,
    winTradesCount,
    winRatePct,
    roundsPlayed,
    shareData,
    leaderboardGameId: record?.record.game_id ?? gameSession?.game_id ?? null,
    launchRound,
    startRound,
    startNewGame,
    goHome,
    handleDecide,
    handleAdvance,
    aiEnabled,
    onToggleAi: toggleAi,
    handleTogglePause,
    handlePatchNickname,
    retrySaveRecord: () => {
      if (gameSession) void saveRecordNow(gameSession.game_token, nickname);
    },
    triggerChallengeCompleteCutin,
  };
}
