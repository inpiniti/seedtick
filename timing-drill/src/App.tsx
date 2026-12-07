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
import { CandleChart } from "./components/CandleChart";
import { ChartFxOverlay } from "./components/ChartFxOverlay";
import { DecisionBar } from "./components/DecisionBar";
import { FinishPanel } from "./components/FinishPanel";
import { LeaderboardModal } from "./components/LeaderboardModal";
import { LiveHud } from "./components/LiveHud";
import { MatchmakingShutter } from "./components/MatchmakingShutter";
import { RevealPanel } from "./components/RevealPanel";
import { VerdictStamp } from "./components/VerdictStamp";
import { Week52Gauge } from "./components/Week52Gauge";
import { gsap, prefersReducedMotion, useGSAP } from "./motion/gsapSetup";
import { playSfx, readSoundPreference, setSfxEnabled } from "./motion/sfx";
import type { ChartBridge, FxEvent } from "./motion/types";
import { useOdometer } from "./motion/useOdometer";
import { useScrambleText } from "./motion/useScrambleText";
import { SHARE_SITE_URL, type ShareCardData } from "./shareCard";
import { tierOf, targetDays } from "./tier";
import { usePersistedState } from "./usePersistedState";
import type {
  Bar,
  BenchmarkInfo,
  ChallengeYears,
  DecisionResult,
  GameSession,
  Market,
  RecordResponse,
  RoundCreated,
  RoundSummary,
  TimingMode,
  UserAction,
  ViewResponse,
} from "./types";

type Phase = "idle" | "loading" | "playing" | "long" | "revealed";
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

const MARKET_LABELS: Record<Market, string> = {
  US: "미국", KR: "한국", JP: "일본", CN: "중국", HK: "홍콩", TW: "대만",
  IN: "인도", SG: "싱가포르", AU: "호주", DE: "독일", GB: "영국", FR: "프랑스",
  CH: "스위스", NL: "네덜란드", IT: "이탈리아", ES: "스페인", SE: "스웨덴",
  CA: "캐나다", BR: "브라질", MX: "멕시코", ZA: "남아프리카", ID: "인도네시아",
  TR: "튀르키예", NZ: "뉴질랜드",
};

const ASIAN_MARKETS: Market[] = ["JP", "CN", "HK", "TW", "IN", "SG", "ID", "TR"];
const EUROPEAN_MARKETS: Market[] = ["DE", "GB", "FR", "CH", "NL", "IT", "ES", "SE"];
const OCEANIAN_MARKETS: Market[] = ["AU", "NZ"];
const AMERICAS_MARKETS: Market[] = ["CA", "BR", "MX"];

function marketBadgeClass(market: Market | undefined): string {
  if (!market) return "hidden";
  if (market === "KR") return "kr";
  if (market === "US") return "us";
  if (ASIAN_MARKETS.includes(market)) return "asia";
  if (EUROPEAN_MARKETS.includes(market)) return "europe";
  if (OCEANIAN_MARKETS.includes(market)) return "oceania";
  if (AMERICAS_MARKETS.includes(market)) return "americas";
  if (market === "ZA") return "africa";
  return "global";
}

function buildResultMarkers(result: DecisionResult): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  if (result.entry_time && result.entry_price !== null) {
    markers.push({
      time: result.entry_time as UTCTimestamp,
      position: "atPriceBottom",
      shape: "arrowUp",
      color: "#3182f6",
      text: "매수",
      size: 2,
      price: result.entry_price,
    });
  }
  if (result.exit_time) {
    markers.push({
      time: result.exit_time as UTCTimestamp,
      position: "atPriceTop",
      shape: "arrowDown",
      color: isSell ? "#f04452" : "#8b95a1",
      text: isSell ? "매도" : "패스",
      size: 2,
      price: result.exit_price,
    });
  }
  return markers;
}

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
  const [phase, setPhase] = useState<Phase>("idle");
  const [round, setRound] = useState<RoundCreated | null>(null);
  const [view, setView] = useState<ViewResponse | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [markers, setMarkers] = useState<SeriesMarker<Time>[]>([]);
  const [revealView, setRevealView] = useState<"full" | "trade">("full");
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
  const [benchmarks, setBenchmarks] = useState<BenchmarkInfo[]>([]);
  const [record, setRecord] = useState<RecordResponse | null>(null);
  const [recordBusy, setRecordBusy] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  // view 폴링이 같은 결과를 여러 번 줘도 손익은 라운드당 한 번만 반영한다.
  const settledRoundsRef = useRef<Set<string>>(new Set());
  // 결정 요청 전에 시작된 view 응답이 새 상태를 덮어쓰지 않도록 구분한다.
  const decisionSeqRef = useRef(0);
  // 완주 기록은 한 게임당 한 번만 자동 저장한다.
  const recordingRef = useRef<Set<string>>(new Set());
  // 오류 배너의 '다시 시도하기'가 실패한 요청을 다시 보내도록 한다.
  const retryRef = useRef<() => void>(() => {});

  // 보유 중 HUD를 접어두면 다음 라운드·새로고침 후에도 툴바에 작게 유지한다.
  const [hudCollapsed, setHudCollapsed] = usePersistedState<boolean>(
    "timing-drill:v2:hud-collapsed",
    false,
    (value): value is boolean => typeof value === "boolean",
  );
  // ── 모션 레이어 상태 (서버 상태·세션 복구 로직과 완전히 분리) ──
  const [soundOn, setSoundOn] = useState(readSoundPreference);
  const [fx, setFx] = useState<FxEvent | null>(null);
  const [streamCount, setStreamCount] = useState(0);
  const rootRef = useRef<HTMLElement | null>(null);
  const lobbyRef = useRef<HTMLElement | null>(null);
  const chartBridgeRef = useRef<ChartBridge | null>(null);
  const fxIdRef = useRef(0);
  const lastBeatRef = useRef<string | null>(null);
  const tierSfxPlayedRef = useRef(false);

  useEffect(() => {
    setSfxEnabled(soundOn);
  }, [soundOn]);

  // 폴링·결정·수동 진행이 같은 응답 처리 로직을 공유한다.
  const applyView = useCallback(
    (res: ViewResponse) => {
      if (res.new_bars.length > 0) {
        setBars((previous) => [...previous, ...res.new_bars]);
      }
      if (res.result) setMarkers(buildResultMarkers(res.result));
      if (res.game) setGameSession(res.game);
      setPaused(res.paused);
      setView(res);
      setPhase(res.status);
    },
    [setGameSession],
  );

  // 진행 상태만 종료하고 자산·일수·게임 세션은 유지한다(이어하기 가능).
  const goHome = useCallback(() => {
    setRecovery(null);
    setPaused(false);
    setRound(null);
    setView(null);
    setBars([]);
    setMarkers([]);
    setError(null);
    setBusy(false);
    setPhase("idle");
    setStreamCount(0);
    setFx(null);
  }, []);

  const benchmarkOf = useCallback(
    (years: ChallengeYears): BenchmarkInfo =>
      benchmarks.find((item) => item.years === years) ?? FALLBACK_BENCHMARKS[years],
    [benchmarks],
  );

  const launchRound = useCallback(
    async (session: GameSession | null, nextCapital: number) => {
      setPhase("loading");
      setError(null);
      setRecovery(null);
      setPaused(false);
      setRound(null);
      setView(null);
      setBars([]);
      setMarkers([]);
      setRevealView("full");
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
          setPhase("revealed");
          return;
        }
        setBars(created.context_bars);
        setPhase("playing");
      } catch (err) {
        if (isSessionExpired(err)) {
          setRecovery("session-expired");
          setError(null);
        } else {
          retryRef.current = () => void launchRound(session, nextCapital);
          setError(messageOf(err));
        }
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
    setPhase("loading");
    setError(null);
    try {
      const session = await startGame(selectedYears, selectedMode);
      settledRoundsRef.current.clear();
      recordingRef.current.clear();
      setHistory([]);
      setRecord(null);
      setRecordError(null);
      setGameSession(session);
      setCapitalKrw(session.initial_capital_krw);
      setCumulativeDays(0);
      await launchRound(session, session.initial_capital_krw);
    } catch (err) {
      retryRef.current = () => void startNewGame();
      setError(messageOf(err));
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
  }, [phase, recovery, paused, round?.round_id, round?.mode, applyView]);

  const result = view?.result ?? null;
  const resultKey = result ? `${round?.round_id ?? ""}:${result.exit_time}:${result.action}` : null;

  // 해답 공개: 미래 봉을 한 번에 붓지 않고 0.65초 동안 시간을 감아 보여준다.
  useEffect(() => {
    if (!result || !resultKey) return;
    playSfx("reveal");
    const total = result.future_bars.length;
    if (total === 0 || prefersReducedMotion()) {
      setStreamCount(total);
      return;
    }
    setStreamCount(0);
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
    };
  }, [result, resultKey]);

  useEffect(() => {
    if (!result || !round || settledRoundsRef.current.has(round.round_id)) return;
    settledRoundsRef.current.add(round.round_id);
    // 플레이 없이 자동 청산된 라운드(구버전 분석기 응답)는 손익·일수에 반영하지 않는다.
    if (result.instant) return;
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
  }, [result, round, view?.game, gameSession?.game_id, capitalKrw, cumulativeDays, setCapitalKrw, setCumulativeDays, setGameSession, setHistory]);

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
      setFx({
        id: ++fxIdRef.current,
        type: action === "BUY" ? "buy" : action === "SELL" ? "sell" : "pass",
        point,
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
    { dependencies: [phase], revertOnUpdate: true },
  );

  useGSAP(
    () => {
      if (phase !== "idle" || !lobbyRef.current || prefersReducedMotion()) return;
      gsap.fromTo(
        lobbyRef.current.querySelectorAll(".year-option.selected, .mode-option.selected"),
        { scale: 0.9 },
        { scale: 1, duration: 0.32, ease: "back.out(2.4)", stagger: 0.03 },
      );
    },
    { dependencies: [phase, selectedYears, selectedMode], revertOnUpdate: true },
  );

  // 새 봉이 열릴 때마다 아주 낮은 볼륨의 박자음을 준다.
  useEffect(() => {
    const time = view?.current_time;
    if (!time || time === lastBeatRef.current) return;
    lastBeatRef.current = time;
    if ((phase === "playing" || phase === "long") && !paused && recovery === null) {
      playSfx("beat");
    }
  }, [view?.current_time, phase, paused, recovery]);

  // 완주 순간 티어 승급 임팩트.
  useEffect(() => {
    if (gameOver && !tierSfxPlayedRef.current) {
      tierSfxPlayedRef.current = true;
      playSfx("tier");
    }
    if (!gameOver) tierSfxPlayedRef.current = false;
  }, [gameOver]);

  // 아케이드 키보드: B/Space 매수·매도, P 패스, → 수동 진행, Enter 다음 라운드, K 일시정지.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || leaderboardOpen) return;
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
        void handleDecide(phase === "long" ? "SELL" : "BUY");
      } else if (key === "p") {
        if (!playable || phase === "long") return;
        event.preventDefault();
        void handleDecide("PASS");
      } else if (event.key === "ArrowRight") {
        if (!playable || round?.mode !== "manual") return;
        event.preventDefault();
        void handleAdvance();
      } else if (event.key === "Enter") {
        if (!revealed || !result || gameOver) return;
        event.preventDefault();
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
        void handleTogglePause();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    busy,
    gameOver,
    handleAdvance,
    handleDecide,
    handleTogglePause,
    leaderboardOpen,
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
    onToggleCollapsed: () => setHudCollapsed((value) => !value),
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
  const analytics = useMemo(() => buildAnalytics(gameHistory, INITIAL_CAPITAL_KRW), [gameHistory]);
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
      equityCurve: analytics.equityCurve,
      mddPct: analytics.mddPct,
      tradesCount,
      winRatePct,
      percentile: record?.my_rank?.percentile ?? null,
      disposition: analytics.disposition,
      siteUrl: SHARE_SITE_URL,
    }),
    [years, gameSession?.mode, selectedMode, nickname, tier, isWin, totalReturnPct, benchmark.return_pct, alphaPct, analytics, tradesCount, winRatePct, record?.my_rank?.percentile],
  );

  return (
    <main
      className={`app ${holding ? (hudTone === "up" ? "aura-profit" : hudTone === "down" ? "aura-loss" : "") : ""}`}
      ref={rootRef}
    >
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
          <button
            type="button"
            className="action-button secondary lb-open"
            onClick={() => setLeaderboardOpen(true)}
          >
            순위표
          </button>
          {(phase === "playing" || phase === "long" || phase === "revealed" || recovery) && (
            <button type="button" className="action-button secondary header-home" onClick={goHome}>
              처음으로
            </button>
          )}
        </div>
      </header>

      <section className="account-bar" aria-label="누적 계좌">
        <span className="account-label">내 자산</span>
        <strong className="account-value" ref={capitalValueRef}>
          {krw(capitalKrw)}
        </strong>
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
          className="game-progress-fill"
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
          <div className="lobby-anim title-mask">
            <h2>어떤 챌린지를 도전할까요?</h2>
          </div>
          <p className="lobby-anim">
            연 250거래일 기준으로 기간을 골라요. 누적 거래일을 채우면 S&P 500 같은 기간 상승률과
            비교해 승패와 <strong>티어</strong>가 정해지고, 닉네임으로 순위표에 남아요. 로그인은 필요 없어요.
            실제 주문은 나가지 않아요.
          </p>
          <div className="years-select lobby-anim" role="radiogroup" aria-label="챌린지 기간">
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
          <div className="mode-select lobby-anim" role="radiogroup" aria-label="봉 진행 방식">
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
                <span>{option.caption}</span>
                {option.value !== "manual" && (
                  <span
                    className="beat-preview"
                    style={{ "--beat-ms": `${MODE_BEAT_MS[option.value]}ms` } as CSSProperties}
                    aria-hidden="true"
                  >
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </button>
            ))}
          </div>
          {inProgress && (
            <button
              type="button"
              className="action-button primary start-button lobby-anim"
              onClick={() => void launchRound(gameSession, capitalKrw)}
            >
              이어하기 ({gameSession?.challenge_years}년 · {cumulativeDays.toLocaleString("ko-KR")}/
              {totalTargetDays.toLocaleString("ko-KR")}일)
            </button>
          )}
          <button
            type="button"
            className={`action-button ${inProgress ? "secondary" : "primary"} start-button lobby-anim`}
            onClick={() => void startNewGame()}
          >
            {gameOver ? "새 챌린지 시작하기" : inProgress ? "새 챌린지 시작 (기록 초기화)" : "챌린지 시작하기"}
          </button>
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
          <section className="round-head">
            <div className="round-title">
              <strong className="symbol">
                {revealed && identity ? <span ref={symbolRef}>{identity.symbol}</span> : "???"}
              </strong>
              <span className="stock-name">{shownName}</span>
              <span className={`market-badge ${marketBadgeClass(identity?.market)}`}>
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

          <section className="chart-card">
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
              toolbarStatus={
                <LiveHud {...hudProps} active={holding && hudCollapsed} collapsed />
              }
              overlay={
                <>
                  <ChartFxOverlay
                    bridgeRef={chartBridgeRef}
                    fx={fx}
                    active={phase === "playing" || phase === "long"}
                    tone={hudTone}
                  />
                  <LiveHud
                    {...hudProps}
                    active={holding && !hudCollapsed}
                    collapsed={false}
                  />
                  <VerdictStamp result={result} visible={revealed} />
                </>
              }
            />
          </section>

          <div className="action-slot" aria-live="polite">
            {revealed && result ? (
              gameOver ? (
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
                  shareData={shareData}
                  onSaveNickname={(name) => void handlePatchNickname(name)}
                  onRetryRecord={() => {
                    if (gameSession) void saveRecordNow(gameSession.game_token, nickname);
                  }}
                  onLeaderboard={() => setLeaderboardOpen(true)}
                  onRestart={() => void startNewGame()}
                />
              ) : (
                <RevealPanel
                  result={result}
                  onNext={() => void startRound()}
                  onRestart={() => void startNewGame()}
                />
              )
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
          </div>
        </>
      )}

        </> 
      )}

      <MatchmakingShutter
        active={phase === "loading"}
        years={years}
        mode={round?.mode ?? selectedMode}
      />

      <footer>
        시드 1천만원 · 매수·매도 슬리피지 0.5% · 승·패 모두 익명 기록 · 자산·일수는 새로고침 후에도 유지돼요
      </footer>

      <LeaderboardModal
        open={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        initialYears={years}
        gameId={leaderboardGameId}
      />
    </main>
  );
}
